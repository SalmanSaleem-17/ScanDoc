package expo.modules.scandoc

import org.opencv.core.*
import org.opencv.imgproc.Imgproc
import kotlin.math.*

data class DetectedPage(
  val corners: List<Point>, val confidence: Double, val coverage: Double,
  val sharpness: Double, val brightness: Double, val glare: Double,
  val perspective: Double, val fullyVisible: Boolean
)

class PageSignature(private val detail: ByteArray) {
  fun differsFrom(other: PageSignature): Boolean {
    // Small shifts account for a slightly different estimate of the same edges.
    for (dy in -1..1) for (dx in -1..1) {
      var common = 0
      var total = 0
      for (y in 2 until HEIGHT - 2) for (x in 2 until WIDTH - 2) {
        val a = detail[y * WIDTH + x].toInt()
        val b = other.detail[(y + dy) * WIDTH + x + dx].toInt()
        common += min(a, b)
        total += max(a, b)
      }
      if (total == 0 || common.toDouble() / total >= .44) return false
    }
    return true
  }

  companion object {
    const val WIDTH = 32
    const val HEIGHT = 40
  }
}

/**
 * Finds the page in a greyscale frame. Owns reusable native buffers; call only
 * on a single analysis executor.
 *
 * A page is rarely one clean closed outline: a thumb covers a corner, an edge
 * fades into a light desk, the paper curls. So candidates come from three
 * sources and are all judged by the same measure:
 *  - straight lines (Hough) on an image with the text closed away, paired
 *    two-by-two into quadrilaterals, with the frame borders available as
 *    sides for a page that runs off the picture;
 *  - convex hulls of outlines and of bright regions, cut down to four sides;
 *  - the quad from the previous frame, re-measured on this one.
 * Each candidate is scored side by side: is there an edge under the whole
 * side, is one side of it consistently brighter than the other, is the strip
 * just inside it blank like a margin. The weakest side counts heavily, so a
 * box drawn through text or along a table edge loses to the page itself.
 * The winner's sides are then refitted to the strongest step along them,
 * which places corners more exactly than any outline approximation.
 */
class DocumentDetector : AutoCloseable {
  private val small = Mat(); private val work = Mat(); private val smooth = Mat(); private val flat = Mat()
  private val edgesFlat = Mat(); private val edgesFine = Mat(); private val near = Mat()
  private val busy = Mat(); private val binary = Mat(); private val segments = Mat(); private val detail = Mat()
  private val hierarchy = Mat(); private val mask = Mat()
  private val lap = Mat(); private val clipped = Mat()
  private val signatureImage = Mat(); private val signatureBackground = Mat()
  private val signatureSize = Size(PageSignature.WIDTH.toDouble(), PageSignature.HEIGHT.toDouble())
  private val signatureCorners = MatOfPoint2f(
    Point(0.0, 0.0), Point(signatureSize.width - 1, 0.0),
    Point(signatureSize.width - 1, signatureSize.height - 1), Point(0.0, signatureSize.height - 1)
  )
  private val signaturePixels = ByteArray(PageSignature.WIDTH * PageSignature.HEIGHT)
  private val backgroundPixels = ByteArray(signaturePixels.size)
  private val kernel = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(3.0, 3.0))
  private val wide = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(5.0, 5.0))
  private var closing: Mat? = null; private var closingSize = 0
  private var flatPx = ByteArray(0); private var nearPx = ByteArray(0)
  private var busyPx = ByteArray(0); private var smoothPx = ByteArray(0); private var detailPx = ByteArray(0)
  private var w = 0; private var h = 0; private var reach = 5.0

  private class Line(val x: Double, val y: Double, val dx: Double, val dy: Double, var weight: Double, val border: Boolean) {
    var from = 0.0; var to = 0.0
    val angle: Double get() { val a = atan2(dy, dx); return if (a < 0) a + PI else if (a >= PI) a - PI else a }
    fun offset(px: Double, py: Double) = (px - x) * -dy + (py - y) * dx
  }
  private class Candidate(val quad: List<Point>, val score: Double, val signs: IntArray, val borders: BooleanArray)

  fun detect(gray: Mat, previous: List<Point>? = null, maxEdge: Int = 640): DetectedPage? {
    val longest = max(gray.cols(), gray.rows())
    if (longest < 64) return null
    // `small` is what sharpness, brightness and the page signature are
    // measured on, at the size their thresholds were set for; the search for
    // the page runs on a smaller copy.
    val scale = min(1.0, min(maxEdge, QUALITY_EDGE).toDouble() / longest)
    Imgproc.resize(gray, small, Size(round(gray.cols() * scale), round(gray.rows() * scale)), 0.0, 0.0, Imgproc.INTER_AREA)
    val reduce = min(1.0, WORK_EDGE.toDouble() / max(small.cols(), small.rows()))
    if (reduce < 1) Imgproc.resize(small, work, Size(round(small.cols() * reduce), round(small.rows() * reduce)), 0.0, 0.0, Imgproc.INTER_AREA) else small.copyTo(work)
    w = work.cols(); h = work.rows()
    val side = min(w, h)
    Imgproc.GaussianBlur(work, smooth, Size(5.0, 5.0), 0.0)
    // Closing removes dark strokes narrower than the kernel, so `flat` shows
    // the paper as one bright shape without its text.
    val k = (side / 48).coerceIn(5, 15) or 1
    if (closingSize != k) { closing?.release(); closing = Imgproc.getStructuringElement(Imgproc.MORPH_RECT, Size(k.toDouble(), k.toDouble())); closingSize = k }
    Imgproc.morphologyEx(work, flat, Imgproc.MORPH_CLOSE, closing)
    Imgproc.GaussianBlur(flat, flat, Size(5.0, 5.0), 0.0)
    reach = k / 2.0 + 3.0
    val mean = MatOfDouble(); val deviation = MatOfDouble()
    val contrast = try { Core.meanStdDev(smooth, mean, deviation); deviation.toArray()[0] } finally { mean.release(); deviation.release() }
    // Contrast, not paper brightness, sets edge thresholds: light-on-light pages need lower thresholds.
    val low = (contrast * .65).coerceIn(12.0, 60.0); val high = (contrast * 1.8).coerceIn(35.0, 150.0)
    Imgproc.Canny(flat, edgesFlat, low, high)
    Imgproc.Canny(smooth, edgesFine, low, high)
    Core.bitwise_or(edgesFlat, edgesFine, near); Imgproc.dilate(near, near, wide)
    Imgproc.dilate(edgesFine, busy, kernel)
    flatPx = pixels(flat, flatPx); nearPx = pixels(near, nearPx); busyPx = pixels(busy, busyPx); smoothPx = pixels(smooth, smoothPx)

    val before = previous?.takeIf { it.size == 4 }
    val quads = ArrayList<List<Point>>()
    before?.let { quads.add(it.map { p -> Point(p.x * w, p.y * h) }) }
    Imgproc.dilate(edgesFlat, binary, kernel)
    fromOutlines(binary, 10, quads)
    Imgproc.threshold(flat, binary, 0.0, 255.0, Imgproc.THRESH_BINARY or Imgproc.THRESH_OTSU)
    Imgproc.morphologyEx(binary, binary, Imgproc.MORPH_OPEN, kernel)
    fromOutlines(binary, 6, quads)
    val lines = ArrayList<Line>()
    findLines(edgesFlat, lines)
    fromLines(lines, quads)
    var ranked = rank(quads, before)
    // Thin shadow lines (white paper on a white desk) only exist in the
    // unclosed image, which also holds every line of text. It is consulted
    // for still photos only, when the cleaner image gave no convincing page
    // and the picture is not so busy that the search would take long.
    if (maxEdge > QUALITY_EDGE && (ranked.isEmpty() || ranked[0].score < FALLBACK_BELOW) && Core.countNonZero(edgesFine) < w * h * .09) {
      findLines(edgesFine, lines)
      quads.clear(); fromLines(lines, quads)
      ranked = (ranked + rank(quads, before)).sortedByDescending { it.score }
    }
    if (ranked.isEmpty()) return null
    // Sides are refitted before the final comparison: a hull or a Hough line
    // is a pixel or two off, which costs it support it would otherwise have.
    // The best few different shapes: near-copies of one already taken would
    // only be fitted onto the same edges again.
    val distinct = ArrayList<Candidate>()
    for (candidate in ranked) {
      if (distinct.none { alike(it.quad, candidate.quad, 3.0) }) distinct.add(candidate)
      if (distinct.size == REFINE_TOP) break
    }
    val refined = distinct.map { candidate ->
      val moved = refit(candidate.quad, smoothPx, w, h, 4, candidate.signs, candidate.borders)
      val again = moved?.let { evaluate(it, before) }
      if (again != null && again.score >= candidate.score) again else candidate
    }.sortedByDescending { it.score }
    var best = refined[0]
    // Prefer the page over something printed on it: an enclosing quad that
    // scores about as well is the better answer.
    for (other in refined) {
      if (other === best || other.score < best.score - .05) continue
      if (area(other.quad) > area(best.quad) * 1.2 && best.quad.all { inside(other.quad, it, 3.0) }) best = other
    }
    if (before != null) {
      // Hysteresis: of the candidates about as good as the best, keep the one
      // nearest to the last frame's page, so two near-equal readings of a
      // curled edge do not alternate from frame to frame.
      val floor = best.score - .06
      val tracked = refined.filter { it.score >= floor }.map { it to displacement(normal(it.quad), before) }.filter { it.second < .08 }.minByOrNull { it.second }
      if (tracked != null) best = tracked.first
    }
    if (best.score < MIN_SCORE) return null
    var p = normal(best.quad)
    if (maxEdge > QUALITY_EDGE && longest > QUALITY_EDGE) {
      // Still photos: the same side fit again on a larger copy.
      val fine = min(1.0, maxEdge.toDouble() / longest)
      Imgproc.resize(gray, detail, Size(round(gray.cols() * fine), round(gray.rows() * fine)), 0.0, 0.0, Imgproc.INTER_AREA)
      Imgproc.GaussianBlur(detail, detail, Size(3.0, 3.0), 0.0)
      detailPx = pixels(detail, detailPx)
      val dw = detail.cols(); val dh = detail.rows()
      val ratio = dw.toDouble() / w
      val moved = refit(p.map { Point(it.x * dw, it.y * dh) }, detailPx, dw, dh, (3 * ratio).roundToInt().coerceIn(3, 12), best.signs, best.borders)
      val candidate = moved?.map { Point((it.x / dw).coerceIn(0.0, 1.0), (it.y / dh).coerceIn(0.0, 1.0)) }
      if (candidate != null && displacement(candidate, p) < .02 && geometry(candidate.map { Point(it.x * w, it.y * h) }) > .3) p = candidate
    }
    mask.create(small.rows(), small.cols(), CvType.CV_8UC1); mask.setTo(Scalar(0.0))
    val poly = MatOfPoint(*p.map { Point(it.x * small.cols(), it.y * small.rows()) }.toTypedArray())
    try { Imgproc.fillConvexPoly(mask, poly, Scalar(255.0)) } finally { poly.release() }
    // Erode away the paper boundary: measure detail in the page, not the desk edge.
    Imgproc.erode(mask, mask, kernel, Point(-1.0, -1.0), 3)
    val brightness = Core.mean(small, mask).`val`[0] / 255.0
    Imgproc.Laplacian(small, lap, CvType.CV_32F)
    val avg = MatOfDouble(); val std = MatOfDouble()
    val variance = try { Core.meanStdDev(lap, avg, std, mask); std.toArray()[0].pow(2) } finally { avg.release(); std.release() }
    Imgproc.threshold(small, clipped, 252.0, 255.0, Imgproc.THRESH_BINARY)
    Core.bitwise_and(clipped, mask, clipped)
    val clippedRatio = Core.countNonZero(clipped).toDouble() / max(1, Core.countNonZero(mask))
    // Clipping alone cannot distinguish white paper from glare; only flag severe clipping.
    val glare = if (clippedRatio > .65 && brightness > .92) clippedRatio else 0.0
    return DetectedPage(p, best.score, area(p), variance, brightness, glare, geometry(p.map { Point(it.x * w, it.y * h) }), p.all { it.x in .018.. .982 && it.y in .018.. .982 })
  }

  private fun pixels(source: Mat, into: ByteArray): ByteArray {
    val size = source.rows() * source.cols()
    val target = if (into.size == size) into else ByteArray(size)
    source.get(0, 0, target)
    return target
  }
  /** Whether two quads have every corner within `limit` pixels of the other's. */
  private fun alike(a: List<Point>, b: List<Point>, limit: Double): Boolean {
    for (i in 0..3) if (abs(a[i].x - b[i].x) > limit || abs(a[i].y - b[i].y) > limit) return false
    return true
  }
  private fun normal(q: List<Point>) = q.map { Point((it.x / w).coerceIn(0.0, 1.0), (it.y / h).coerceIn(0.0, 1.0)) }

  private fun rank(quads: List<List<Point>>, before: List<Point>?): List<Candidate> {
    val scored = ArrayList<Candidate>()
    // The same shape arrives several times (a hull, its rectangle, a pair of
    // lines); it is measured once.
    val seen = ArrayList<List<Point>>()
    for (quad in quads) {
      if (seen.any { alike(it, quad, 1.5) }) continue
      seen.add(quad)
      evaluate(quad, before)?.let { scored.add(it) }
    }
    scored.sortByDescending { it.score }
    return scored
  }

  /** Outlines of a binary image, each reduced to the four-sided shape around its convex hull. */
  private fun fromOutlines(image: Mat, limit: Int, out: MutableList<List<Point>>) {
    val contours = ArrayList<MatOfPoint>()
    Imgproc.findContours(image, contours, hierarchy, Imgproc.RETR_LIST, Imgproc.CHAIN_APPROX_SIMPLE)
    try {
      val minimum = w * h * MIN_COVERAGE
      val large = contours.map { it to abs(Imgproc.contourArea(it)) }.filter { it.second >= minimum }.sortedByDescending { it.second }.take(limit)
      for ((contour, _) in large) {
        val indices = MatOfInt()
        val hull = try {
          Imgproc.convexHull(contour, indices)
          val points = contour.toArray()
          indices.toArray().map { points[it] }
        } finally { indices.release() }
        if (hull.size < 4) continue
        val curve = MatOfPoint2f(*hull.toTypedArray()); val approx = MatOfPoint2f()
        try {
          val length = Imgproc.arcLength(curve, true)
          var polygon: List<Point> = hull
          for (epsilon in doubleArrayOf(.012, .02, .035, .05, .08)) {
            Imgproc.approxPolyDP(curve, approx, epsilon * length, true)
            polygon = approx.toList()
            if (polygon.size <= 4) break
          }
          if (polygon.size == 4) out.add(order(polygon))
          else if (polygon.size in 5..8) fourSides(polygon)?.let { out.add(order(it)) }
          // A crumpled or curled sheet has no four straight sides; its
          // tightest rectangle is still a usable crop.
          val box = Imgproc.minAreaRect(curve)
          val corners = arrayOfNulls<Point>(4); box.points(corners)
          out.add(order(corners.map { Point(it!!.x.coerceIn(0.0, w - 1.0), it.y.coerceIn(0.0, h - 1.0)) }))
        } finally { curve.release(); approx.release() }
      }
    } finally { contours.forEach { it.release() } }
  }

  /** Drops the shortest side of a convex polygon and extends its neighbours until four remain. */
  private fun fourSides(polygon: List<Point>): List<Point>? {
    val points = ArrayList(polygon)
    while (points.size > 4) {
      val n = points.size
      val shortest = (0 until n).minBy { distance(points[it], points[(it + 1) % n]) }
      val a = points[(shortest + n - 1) % n]; val b = points[shortest]
      val c = points[(shortest + 1) % n]; val d = points[(shortest + 2) % n]
      val corner = cross(a.x, a.y, b.x - a.x, b.y - a.y, d.x, d.y, c.x - d.x, c.y - d.y)
      val reachLimit = max(w, h) * .25
      if (corner != null && distance(corner, b) < reachLimit && distance(corner, c) < reachLimit) {
        points[shortest] = Point(corner.x.coerceIn(0.0, w - 1.0), corner.y.coerceIn(0.0, h - 1.0))
        points.removeAt((shortest + 1) % n)
      } else points.removeAt(shortest)
    }
    return points
  }

  /** Straight segments merged into lines, strongest first. */
  private fun findLines(edges: Mat, into: MutableList<Line>) {
    val side = min(w, h).toDouble()
    val minimum = side * .14
    Imgproc.HoughLinesP(edges, segments, 1.0, PI / HOUGH_STEPS, (minimum * .5).toInt().coerceAtLeast(18), minimum, max(4.0, side * .018))
    val count = segments.rows()
    if (count == 0) return
    val data = IntArray(count * 4); segments.get(0, 0, data)
    val orderByLength = (0 until count).sortedByDescending { hypot((data[it * 4 + 2] - data[it * 4]).toDouble(), (data[it * 4 + 3] - data[it * 4 + 1]).toDouble()) }
    val found = ArrayList<Line>()
    for (index in orderByLength.take(160)) {
      val x1 = data[index * 4].toDouble(); val y1 = data[index * 4 + 1].toDouble()
      val x2 = data[index * 4 + 2].toDouble(); val y2 = data[index * 4 + 3].toDouble()
      val length = hypot(x2 - x1, y2 - y1); if (length < 1) continue
      val dx = (x2 - x1) / length; val dy = (y2 - y1) / length
      val existing = found.firstOrNull { abs(it.dx * dy - it.dy * dx) < .07 && abs(it.offset(x1, y1)) < 3.5 && abs(it.offset(x2, y2)) < 3.5 }
      if (existing != null) {
        val t1 = (x1 - existing.x) * existing.dx + (y1 - existing.y) * existing.dy
        val t2 = (x2 - existing.x) * existing.dx + (y2 - existing.y) * existing.dy
        // Overlapping duplicates must not count twice.
        val added = max(0.0, max(t1, t2) - existing.to) + max(0.0, existing.from - min(t1, t2))
        existing.weight += added
        existing.from = min(existing.from, min(t1, t2)); existing.to = max(existing.to, max(t1, t2))
      } else found.add(Line(x1, y1, dx, dy, length, false).also { it.from = 0.0; it.to = length })
    }
    into.addAll(found.filter { it.weight >= side * .18 })
    into.sortByDescending { it.weight }
    while (into.size > MAX_LINES) into.removeAt(into.size - 1)
  }

  /** Every pairing of two roughly parallel lines with two lines across them. */
  private fun fromLines(lines: List<Line>, out: MutableList<List<Point>>) {
    if (lines.size < 2) return
    val reference = lines[0].angle
    fun along(line: Line): Boolean { val d = abs(line.angle - reference); return min(d, PI - d) <= PI / 4 }
    val first = ArrayList<Line>(); val second = ArrayList<Line>()
    for (line in lines) { val group = if (along(line)) first else second; if (group.size < LINES_PER_GROUP) group.add(line) }
    // The frame borders stand in for sides the picture cut off.
    for (line in listOf(Line(0.0, 0.0, 1.0, 0.0, 0.0, true), Line(0.0, h - 1.0, 1.0, 0.0, 0.0, true), Line(0.0, 0.0, 0.0, 1.0, 0.0, true), Line(w - 1.0, 0.0, 0.0, 1.0, 0.0, true)))
      (if (along(line)) first else second).add(line)
    val side = min(w, h).toDouble()
    fun apart(a: Line, b: Line): Boolean {
      if (abs(a.dx * b.dy - a.dy * b.dx) > .6) return false
      // Measured where the lines pass the middle of the picture, so two
      // converging sides of one page are not mistaken for one line.
      val cx = w / 2.0; val cy = h / 2.0
      return abs(a.offset(cx, cy) - (if (a.dx * b.dx + a.dy * b.dy >= 0) b.offset(cx, cy) else -b.offset(cx, cy))) >= side * .12
    }
    val marginX = w * .06; val marginY = h * .06
    for (i in first.indices) for (j in i + 1 until first.size) {
      val a = first[i]; val b = first[j]
      if (!apart(a, b)) continue
      for (m in second.indices) for (n in m + 1 until second.size) {
        val c = second[m]; val d = second[n]
        if ((if (a.border) 1 else 0) + (if (b.border) 1 else 0) + (if (c.border) 1 else 0) + (if (d.border) 1 else 0) > 2 || !apart(c, d)) continue
        val corners = listOf(meet(a, c), meet(a, d), meet(b, d), meet(b, c))
        if (corners.any { it == null || it.x < -marginX || it.x > w - 1 + marginX || it.y < -marginY || it.y > h - 1 + marginY }) continue
        out.add(order(corners.map { Point(it!!.x.coerceIn(0.0, w - 1.0), it.y.coerceIn(0.0, h - 1.0)) }))
      }
    }
  }
  private fun meet(a: Line, b: Line) = cross(a.x, a.y, a.dx, a.dy, b.x, b.y, b.dx, b.dy)
  private fun cross(x1: Double, y1: Double, dx1: Double, dy1: Double, x2: Double, y2: Double, dx2: Double, dy2: Double): Point? {
    val denominator = dx1 * dy2 - dy1 * dx2
    if (abs(denominator) < 1e-6 * max(1.0, hypot(dx1, dy1) * hypot(dx2, dy2))) return null
    val t = ((x2 - x1) * dy2 - (y2 - y1) * dx2) / denominator
    return Point(x1 + dx1 * t, y1 + dy1 * t)
  }
  private fun inside(quad: List<Point>, point: Point, slack: Double): Boolean {
    for (i in 0..3) {
      val a = quad[i]; val b = quad[(i + 1) % 4]
      val length = max(1e-6, distance(a, b))
      if (((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) / length < -slack) return false
    }
    return true
  }

  /** Scores a quad given in work-image pixels, ordered clockwise from the top-left. */
  private fun evaluate(q: List<Point>, before: List<Point>?): Candidate? {
    val side = min(w, h).toDouble()
    val coverage = area(q) / (w.toDouble() * h)
    if (coverage < MIN_COVERAGE || coverage > .985) return null
    for (i in 0..3) {
      val a = q[i]; val b = q[(i + 1) % 4]; val c = q[(i + 2) % 4]
      if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return null
    }
    if ((0..3).minOf { distance(q[it], q[(it + 1) % 4]) } < side * .06) return null
    val shape = geometry(q)
    if (shape < .32) return null
    val cx = q.sumOf { it.x } / 4; val cy = q.sumOf { it.y } / 4
    val signs = IntArray(4); val borders = BooleanArray(4)
    val support = DoubleArray(4); val magnitude = DoubleArray(4)
    var brighter = 0; var darker = 0
    var innerLow = 255.0; var innerHigh = 0.0; var stepped = 0
    val edge = 2.5
    for (i in 0..3) {
      val a = q[i]; val b = q[(i + 1) % 4]
      val length = distance(a, b)
      val dx = (b.x - a.x) / length; val dy = (b.y - a.y) / length
      var nx = -dy; var ny = dx
      if ((cx - a.x) * nx + (cy - a.y) * ny < 0) { nx = -nx; ny = -ny }
      borders[i] = (a.x <= edge && b.x <= edge) || (a.y <= edge && b.y <= edge) || (a.x >= w - 1 - edge && b.x >= w - 1 - edge) || (a.y >= h - 1 - edge && b.y >= h - 1 - edge)
      if (borders[i]) { support[i] = BORDER_SUPPORT; continue }
      val count = (length / 5).toInt().coerceIn(10, 44)
      var on = 0; var cluttered = 0; var checked = 0; var measured = 0
      val steps = DoubleArray(count); val inner = DoubleArray(count)
      for (s in 0 until count) {
        val t = .06 + .88 * (s + .5) / count
        val x = a.x + (b.x - a.x) * t; val y = a.y + (b.y - a.y) * t
        val xi = x.roundToInt().coerceIn(0, w - 1); val yi = y.roundToInt().coerceIn(0, h - 1)
        if (nearPx[yi * w + xi].toInt() != 0) on++
        val mx = (x + nx * 5).roundToInt(); val my = (y + ny * 5).roundToInt()
        if (mx in 0 until w && my in 0 until h) { checked++; if (busyPx[my * w + mx].toInt() != 0) cluttered++ }
        val ix = (x + nx * reach).roundToInt(); val iy = (y + ny * reach).roundToInt()
        val ox = (x - nx * reach).roundToInt(); val oy = (y - ny * reach).roundToInt()
        if (ix in 0 until w && iy in 0 until h && ox in 0 until w && oy in 0 until h) {
          inner[measured] = (flatPx[iy * w + ix].toInt() and 255).toDouble()
          steps[measured] = inner[measured] - (flatPx[oy * w + ox].toInt() and 255)
          measured++
        }
      }
      val onLine = on.toDouble() / count
      val clutter = if (checked > 0) cluttered.toDouble() / checked else 0.0
      var step = 0.0
      if (measured >= count * .6) {
        val median = steps.copyOf(measured).also { it.sort() }[measured / 2]
        magnitude[i] = abs(median)
        if (abs(median) >= STEP_MIN) {
          val sign = if (median > 0) 1 else -1
          // Capped, so the shaded end of a side still counts as the same edge.
          val threshold = (abs(median) * .4).coerceIn(STEP_MIN, STEP_MIN * 2)
          step = (0 until measured).count { steps[it] * sign >= threshold }.toDouble() / count
          if (step >= .45) {
            signs[i] = sign; stepped++
            if (sign > 0) brighter++ else darker++
            val paper = inner.copyOf(measured).also { it.sort() }[measured / 2]
            innerLow = min(innerLow, paper); innerHigh = max(innerHigh, paper)
          }
        }
      }
      support[i] = max(.55 * step + .45 * onLine * (1 - .5 * clutter), .8 * onLine * (1 - clutter))
      // Nothing under a whole side: not worth measuring the rest.
      if (support[i] < .1) return null
    }
    val bordered = borders.count { it }
    // Two sides taken from the frame and no paper-to-background step on the
    // others is a full-frame scan with ruled lines in it, not a page.
    if (bordered > 2 || (bordered == 2 && stepped == 0)) return null
    // A side far fainter than the others is usually a rule, a fold or a
    // shadow inside the page rather than where the paper ends.
    val strongest = magnitude.max()
    if (strongest >= 20) for (i in 0..3) if (!borders[i] && magnitude[i] < strongest * .3) support[i] *= .7
    val sides = .6 * support.sum() / 4 + .4 * support.min()
    // One object has the same kind of edge all the way round.
    val agreement = if (stepped == 0) .4 else abs(brighter - darker).toDouble() / stepped * (if (brighter >= darker) 1.0 else .8)
    val even = if (stepped < 2) .5 else 1 - ((innerHigh - innerLow) / 70).coerceIn(0.0, 1.0)
    val squareness = ((shape - .3) / .5).coerceIn(0.0, 1.0)
    val size = sqrt((coverage / .35).coerceIn(0.0, 1.0))
    val centred = (1.0 - hypot(cx / w - .5, cy / h - .5)).coerceIn(0.0, 1.0)
    val steady = before?.let { (1 - (0..3).maxOf { i -> hypot(q[i].x / w - it[i].x, q[i].y / h - it[i].y) } * 4).coerceIn(0.0, 1.0) } ?: .5
    val score = .54 * sides + .12 * agreement + .06 * even + .10 * squareness + .10 * size + .04 * centred + .04 * steady
    return Candidate(q, score, signs, borders)
  }

  /**
   * Moves each side onto the strongest brightness step near it and returns
   * the corners where the fitted sides meet, or null when that is not an
   * improvement that can be trusted.
   */
  private fun refit(q: List<Point>, px: ByteArray, pw: Int, ph: Int, radius: Int, signs: IntArray, borders: BooleanArray): List<Point>? {
    val cx = q.sumOf { it.x } / 4; val cy = q.sumOf { it.y } / 4
    val lines = Array(4) { DoubleArray(4) }
    fun sample(x: Double, y: Double) = px[y.roundToInt().coerceIn(0, ph - 1) * pw + x.roundToInt().coerceIn(0, pw - 1)].toInt() and 255
    for (i in 0..3) {
      val a = q[i]; val b = q[(i + 1) % 4]
      val length = distance(a, b)
      val dx = (b.x - a.x) / length; val dy = (b.y - a.y) / length
      lines[i] = doubleArrayOf(a.x, a.y, dx, dy)
      if (borders[i] || length < 16) continue
      var nx = -dy; var ny = dx
      if ((cx - a.x) * nx + (cy - a.y) * ny < 0) { nx = -nx; ny = -ny }
      val count = (length / 4).toInt().coerceIn(12, 72)
      val xs = DoubleArray(count); val ys = DoubleArray(count); val strength = DoubleArray(count)
      val gap = max(1.5, radius / 3.0)
      for (s in 0 until count) {
        val t = .08 + .84 * (s + .5) / count
        val x = a.x + (b.x - a.x) * t; val y = a.y + (b.y - a.y) * t
        var bestValue = 0.0; var bestShift = 0
        for (shift in -radius..radius) {
          val difference = (sample(x + nx * (shift + gap), y + ny * (shift + gap)) - sample(x + nx * (shift - gap), y + ny * (shift - gap))).toDouble()
          val value = if (signs[i] != 0) difference * signs[i] else abs(difference)
          // Ties go to the smallest move.
          if (value > bestValue + .5 || (value > bestValue - .5 && abs(shift) < abs(bestShift) && value > 0)) { bestValue = max(value, bestValue); bestShift = shift }
        }
        xs[s] = x + nx * bestShift; ys[s] = y + ny * bestShift; strength[s] = bestValue
      }
      val typical = strength.copyOf().also { it.sort() }[count / 2]
      val threshold = max(6.0, typical * .4)
      var keep = (0 until count).filter { strength[it] >= threshold }
      if (keep.size < count * .45) continue
      var fitted = fit(xs, ys, keep) ?: continue
      // One pass of outlier removal: a fold, a thumb or a neighbouring edge.
      val residuals = keep.map { abs((xs[it] - fitted[0]) * -fitted[3] + (ys[it] - fitted[1]) * fitted[2]) }
      val tolerance = max(1.0, residuals.sorted()[residuals.size / 2] * 2.5)
      val trimmed = keep.filterIndexed { index, _ -> residuals[index] <= tolerance }
      if (trimmed.size >= max(6, keep.size / 2) && trimmed.size < keep.size) { keep = trimmed; fitted = fit(xs, ys, keep) ?: fitted }
      // A fit that swings away from the side it started on has locked onto something else.
      if (abs(fitted[2] * dy - fitted[3] * dx) > .12) continue
      lines[i] = fitted
    }
    val corners = (0..3).map { i ->
      val p = lines[(i + 3) % 4]; val n = lines[i]
      cross(p[0], p[1], p[2], p[3], n[0], n[1], n[2], n[3]) ?: return null
    }
    val limit = radius * 3.0 + 2
    if (corners.indices.any { distance(corners[it], q[it]) > limit }) return null
    return corners.map { Point(it.x.coerceIn(0.0, pw - 1.0), it.y.coerceIn(0.0, ph - 1.0)) }
  }
  /** Total least squares line through the chosen points: a point on it and its unit direction. */
  private fun fit(xs: DoubleArray, ys: DoubleArray, keep: List<Int>): DoubleArray? {
    if (keep.size < 4) return null
    val mx = keep.sumOf { xs[it] } / keep.size; val my = keep.sumOf { ys[it] } / keep.size
    var sxx = 0.0; var syy = 0.0; var sxy = 0.0
    for (i in keep) { val x = xs[i] - mx; val y = ys[i] - my; sxx += x * x; syy += y * y; sxy += x * y }
    val angle = .5 * atan2(2 * sxy, sxx - syy)
    return doubleArrayOf(mx, my, cos(angle), sin(angle))
  }

  /** Compare the page's interior after undoing perspective and local exposure changes. */
  fun signature(corners: List<Point>): PageSignature? {
    val source = MatOfPoint2f(*corners.map { Point(it.x * small.cols(), it.y * small.rows()) }.toTypedArray())
    try {
      val transform = Imgproc.getPerspectiveTransform(source, signatureCorners)
      try {
        Imgproc.warpPerspective(small, signatureImage, transform, signatureSize)
      } finally {
        transform.release()
      }
    } finally {
      source.release()
    }
    Imgproc.GaussianBlur(signatureImage, signatureBackground, Size(5.0, 5.0), 0.0)
    signatureImage.get(0, 0, signaturePixels)
    signatureBackground.get(0, 0, backgroundPixels)
    val detail = ByteArray(signaturePixels.size)
    var populated = 0
    for (y in 2 until PageSignature.HEIGHT - 2) for (x in 2 until PageSignature.WIDTH - 2) {
      val i = y * PageSignature.WIDTH + x
      val darkness = (backgroundPixels[i].toInt() and 255) - (signaturePixels[i].toInt() and 255)
      detail[i] = (darkness - 4).coerceIn(0, 32).toByte()
      if (darkness >= 9) populated++
    }
    return if (populated >= 20) PageSignature(detail) else null
  }

  override fun close() {
    listOf(small, work, smooth, flat, edgesFlat, edgesFine, near, busy, binary, segments, detail,
      hierarchy, mask, lap, clipped, kernel, wide,
      signatureImage, signatureBackground, signatureCorners).forEach { it.release() }
    closing?.release(); closing = null; closingSize = 0
  }
  companion object {
    /** Longest edge of the copy quality is measured on. */
    private const val QUALITY_EDGE = 640
    /** Longest edge of the copy the page is searched on. */
    private const val WORK_EDGE = 512
    /** Angle resolution of the line search: 2 degrees. Line directions come from the segments themselves. */
    private const val HOUGH_STEPS = 90.0
    private const val LINES_PER_GROUP = 6
    private const val MIN_COVERAGE = .035
    private const val MIN_SCORE = .60
    private const val FALLBACK_BELOW = .80
    private const val REFINE_TOP = 4
    private const val MAX_LINES = 14
    /** What a side on the frame border is worth: unknown, neither proven nor refuted. */
    private const val BORDER_SUPPORT = .45
    /** Smallest brightness difference across a side that counts as a step. */
    private const val STEP_MIN = 6.0
    fun distance(a: Point,b: Point) = hypot(a.x-b.x,a.y-b.y)
    fun displacement(a: List<Point>,b: List<Point>) = a.indices.maxOf { distance(a[it],b[it]) }
    fun area(p: List<Point>) = abs(p.indices.sumOf { p[it].x*p[(it+1)%4].y-p[(it+1)%4].x*p[it].y })/2
    fun order(points: List<Point>): List<Point> {
      require(points.size == 4)
      val cx=points.sumOf { it.x }/4; val cy=points.sumOf { it.y }/4
      val sorted=points.sortedBy { atan2(it.y-cy,it.x-cx) }
      val start=sorted.indices.minBy { sorted[it].x+sorted[it].y }
      return (0..3).map { sorted[(start+it)%4] }
    }
    fun geometry(p: List<Point>): Double {
      val cosines=p.indices.map { i ->
        val a=p[(i+3)%4];val b=p[i];val c=p[(i+1)%4]
        abs(((a.x-b.x)*(c.x-b.x)+(a.y-b.y)*(c.y-b.y))/max(.00001,distance(a,b)*distance(c,b)))
      }
      return (1-cosines.max()).coerceIn(0.0,1.0)
    }
  }
}
