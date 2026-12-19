package expo.modules.scandoc

import android.content.Context
import android.graphics.*
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID
import kotlin.math.*

class Images(private val context: Context, private val job: File) {
  fun file(uri: String): File {
    val parsed = Uri.parse(uri); require(parsed.scheme == "file")
    val file = File(requireNotNull(parsed.path)).canonicalFile
    require(listOf(context.filesDir, context.cacheDir).any { file.path.startsWith(it.canonicalPath + File.separator) })
    require(file.isFile)
    return file
  }
  fun load(uri: String, edge: Int): Bitmap {
    val input = file(uri)
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(input.path, bounds)
    require(bounds.outWidth > 0 && bounds.outHeight > 0)
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= edge) sample *= 2
    var bitmap = requireNotNull(BitmapFactory.decodeFile(input.path, BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }))
    val exif = ExifInterface(input)
    val matrix = Matrix()
    if (exif.isFlipped) matrix.postScale(-1f, 1f)
    matrix.postRotate(exif.rotationDegrees.toFloat())
    if (!matrix.isIdentity) {
      val rotated = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
      if (rotated !== bitmap) bitmap.recycle()
      bitmap = rotated
    }
    val scale = edge.toDouble() / maxOf(bitmap.width, bitmap.height)
    if (scale < 1) {
      val resized = Bitmap.createScaledBitmap(bitmap, maxOf(1, (bitmap.width * scale).toInt()), maxOf(1, (bitmap.height * scale).toInt()), true)
      if (resized !== bitmap) bitmap.recycle()
      bitmap = resized
    }
    return bitmap
  }
  /**
   * Draws a small label in the bottom-right corner: light text on a soft dark
   * pill, sized from the page width so it reads the same on any page. Returns
   * a mutable copy when the source cannot be drawn on, recycling the source.
   */
  fun stamp(source: Bitmap, text: String): Bitmap {
    val bitmap = if (source.isMutable) source else source.copy(Bitmap.Config.ARGB_8888, true).also { source.recycle() }
    val canvas = Canvas(bitmap)
    val size = (bitmap.width * 0.024f).coerceIn(14f, 48f)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { textSize = size; color = Color.WHITE; typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD) }
    val padX = size * 0.8f; val padY = size * 0.45f
    val textWidth = paint.measureText(text)
    val margin = size * 0.9f
    val right = bitmap.width - margin; val bottom = bitmap.height - margin
    val rect = RectF(right - textWidth - padX * 2, bottom - size - padY * 2, right, bottom)
    canvas.drawRoundRect(rect, size * 0.6f, size * 0.6f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(150, 15, 23, 42) })
    canvas.drawText(text, rect.left + padX, rect.bottom - padY - paint.descent() + size * 0.1f, paint)
    return bitmap
  }
  /**
   * The person's own watermark, drawn into the page pixels so no viewer can
   * switch it off: one large line along the diagonal, or the text repeated
   * across the whole page. Grey and translucent, so the page stays readable.
   */
  fun overlayText(source: Bitmap, text: String, opacity: Double, tiled: Boolean): Bitmap {
    val bitmap = if (source.isMutable) source else source.copy(Bitmap.Config.ARGB_8888, true).also { source.recycle() }
    val canvas = Canvas(bitmap)
    val w = bitmap.width.toFloat(); val h = bitmap.height.toFloat()
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb((opacity.coerceIn(.05, .6) * 255).roundToInt(), 86, 96, 112)
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      textAlign = Paint.Align.CENTER
    }
    canvas.save()
    if (!tiled) {
      // Sized so the line spans most of the diagonal, whatever its length.
      paint.textSize = 100f
      val measured = paint.measureText(text).coerceAtLeast(1f)
      paint.textSize = (100f * hypot(w, h) * 0.7f / measured).coerceIn(w * 0.03f, w * 0.17f)
      canvas.rotate(-Math.toDegrees(atan2(h.toDouble(), w.toDouble())).toFloat(), w / 2, h / 2)
      canvas.drawText(text, w / 2, h / 2 - (paint.ascent() + paint.descent()) / 2, paint)
    } else {
      paint.textSize = w * 0.042f
      val stepX = paint.measureText(text) + w * 0.14f; val stepY = w * 0.2f
      val reach = hypot(w, h) / 2
      canvas.rotate(-30f, w / 2, h / 2)
      var y = h / 2 - reach; var row = 0
      while (y < h / 2 + reach + stepY) {
        var x = w / 2 - reach - (if (row % 2 == 0) 0f else stepX / 2)
        while (x < w / 2 + reach + stepX) { canvas.drawText(text, x, y, paint); x += stepX }
        y += stepY; row++
      }
    }
    canvas.restore()
    return bitmap
  }
  /**
   * Draws a hand-drawn signature or a text stamp into a box on the page. The
   * box is given as fractions of the page; signature strokes as fractions of
   * the box, so the same signature can be placed at any size.
   */
  fun sign(args: JSONObject): JSONObject {
    val source = load(args.getString("uri"), 2600)
    val bitmap = if (source.isMutable) source else source.copy(Bitmap.Config.ARGB_8888, true).also { source.recycle() }
    try {
      val box = args.getJSONArray("box"); require(box.length() == 4)
      val x = box.getDouble(0); val y = box.getDouble(1); val bw = box.getDouble(2); val bh = box.getDouble(3)
      require(listOf(x, y, bw, bh).all { it.isFinite() } && bw > .01 && bh > .004 && x > -1 && y > -1 && x + bw < 2 && y + bh < 2)
      val rect = RectF((x * bitmap.width).toFloat(), (y * bitmap.height).toFloat(), ((x + bw) * bitmap.width).toFloat(), ((y + bh) * bitmap.height).toFloat())
      val tint = args.optString("color", "#0B2A6F"); require(tint.matches(Regex("#[0-9a-fA-F]{6}")))
      val ink = Color.parseColor(tint)
      val canvas = Canvas(bitmap)
      if (args.optString("kind", "signature") == "stamp") {
        val text = args.getString("text").trim().take(40); require(text.isNotEmpty())
        val line = rect.height() * 0.07f
        val frame = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = line; color = ink; alpha = 225 }
        val inner = RectF(rect).apply { inset(line / 2, line / 2) }
        canvas.drawRoundRect(inner, rect.height() * 0.16f, rect.height() * 0.16f, frame)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink; alpha = 225; typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD); textAlign = Paint.Align.CENTER; textSize = rect.height() * 0.5f }
        val room = rect.width() - line * 5
        val measured = paint.measureText(text)
        if (measured > room) paint.textSize *= room / measured
        canvas.drawText(text, rect.centerX(), rect.centerY() - (paint.ascent() + paint.descent()) / 2, paint)
      } else {
        val strokes = args.getJSONArray("strokes"); require(strokes.length() in 1..600)
        val weight = args.optDouble("weight", 1.0).takeIf { it.isFinite() }?.coerceIn(.4, 3.0) ?: 1.0
        val width = (rect.width() * 0.012f * weight.toFloat()).coerceAtLeast(2f)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = width; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND; color = ink }
        val dot = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = ink }
        var total = 0
        for (index in 0 until strokes.length()) {
          val points = strokes.getJSONArray(index); val count = points.length() / 2
          require(points.length() % 2 == 0 && count >= 1); total += count; require(total <= 40000)
          fun px(i: Int): Float { val v = points.getDouble(i * 2); require(v.isFinite() && v in -.5..1.5); return rect.left + (v * rect.width()).toFloat() }
          fun py(i: Int): Float { val v = points.getDouble(i * 2 + 1); require(v.isFinite() && v in -.5..1.5); return rect.top + (v * rect.height()).toFloat() }
          if (count == 1) { canvas.drawCircle(px(0), py(0), width * 0.6f, dot); continue }
          // Curves through the midpoints, so a slow finger does not leave corners.
          val path = Path(); path.moveTo(px(0), py(0))
          for (i in 1 until count) path.quadTo(px(i - 1), py(i - 1), (px(i - 1) + px(i)) / 2, (py(i - 1) + py(i)) / 2)
          path.lineTo(px(count - 1), py(count - 1))
          canvas.drawPath(path, paint)
        }
      }
      return JSONObject().put("uri", save(bitmap)).put("width", bitmap.width).put("height", bitmap.height)
    } finally { bitmap.recycle() }
  }
  /**
   * Both sides of a card on one A4 page, the way a photocopy shows them: the
   * first image in the top half, the second in the bottom half. "card" draws
   * the long side at 85.6 mm, the real size of an ID or bank card; "large"
   * fills most of the page width for small print.
   */
  fun idCard(args: JSONObject): JSONObject {
    val uris = args.getJSONArray("uris"); require(uris.length() in 1..2)
    val large = args.optString("scale", "card") == "large"
    val pageWidth = 1654; val pageHeight = 2339 // A4 at 200 dpi
    val page = Bitmap.createBitmap(pageWidth, pageHeight, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(page); canvas.drawColor(Color.WHITE)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
      val edge = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2f; color = Color.rgb(196, 202, 212) }
      val long = if (large) pageWidth * 0.72f else pageWidth * 85.6f / 210f
      val slot = pageHeight / 2f
      for (index in 0 until uris.length()) {
        val card = load(uris.getString(index), 1600)
        try {
          var scale = long / maxOf(card.width, card.height)
          scale = minOf(scale, pageWidth * 0.9f / card.width, slot * 0.9f / card.height)
          val w = card.width * scale; val h = card.height * scale
          val cx = pageWidth / 2f; val cy = if (uris.length() == 1) pageHeight * 0.3f else slot * (index + 0.5f)
          val rect = RectF(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)
          canvas.drawBitmap(card, null, rect, paint)
          canvas.drawRect(rect, edge)
        } finally { card.recycle() }
      }
      return JSONObject().put("uri", save(page)).put("width", pageWidth).put("height", pageHeight)
    } finally { page.recycle() }
  }
  /**
   * Enhancement presets, named the way people pick them:
   *  auto   – evens out shadows and lighting that falls off across the page,
   *           so the paper is one white instead of grey in a corner, then a
   *           little contrast; colours are left as they are;
   *  light  – lifts a dark or shadowed photo;
   *  gray   – neutral greyscale with mild contrast;
   *  color  – "magic colour": local contrast (CLAHE on L in Lab) so text
   *           darkens and paper whitens while colours stay, then a touch of
   *           saturation;
   *  bw     – clean black-and-white scan via an adaptive threshold, which
   *           handles uneven lighting that a global threshold would smear.
   * Unknown names return the input untouched.
   */
  fun applyFilter(input: Bitmap, filter: String): Bitmap {
    fun withMatrix(values: FloatArray): Bitmap {
      val out = Bitmap.createBitmap(input.width, input.height, Bitmap.Config.ARGB_8888)
      Canvas(out).drawBitmap(input, 0f, 0f, Paint().apply { colorFilter = ColorMatrixColorFilter(ColorMatrix(values)) })
      return out
    }
    return when (filter) {
      "auto" -> {
        check(org.opencv.android.OpenCVLoader.initLocal())
        val rgba = org.opencv.core.Mat(); val lab = org.opencv.core.Mat()
        val small = org.opencv.core.Mat(); val paper = org.opencv.core.Mat()
        val channels = ArrayList<org.opencv.core.Mat>()
        var kernel: org.opencv.core.Mat? = null
        try {
          org.opencv.android.Utils.bitmapToMat(input, rgba)
          org.opencv.imgproc.Imgproc.cvtColor(rgba, lab, org.opencv.imgproc.Imgproc.COLOR_RGBA2RGB)
          org.opencv.imgproc.Imgproc.cvtColor(lab, lab, org.opencv.imgproc.Imgproc.COLOR_RGB2Lab)
          org.opencv.core.Core.split(lab, channels)
          val light = channels[0]
          // How bright the paper is at each point: on a small copy, closing
          // removes the ink and the blur leaves only the lighting.
          val scale = minOf(1.0, 320.0 / maxOf(light.cols(), light.rows()))
          org.opencv.imgproc.Imgproc.resize(light, small, org.opencv.core.Size(), scale, scale, org.opencv.imgproc.Imgproc.INTER_AREA)
          val k = (maxOf(small.cols(), small.rows()) / 14).coerceAtLeast(5) or 1
          kernel = org.opencv.imgproc.Imgproc.getStructuringElement(org.opencv.imgproc.Imgproc.MORPH_ELLIPSE, org.opencv.core.Size(k.toDouble(), k.toDouble()))
          org.opencv.imgproc.Imgproc.morphologyEx(small, small, org.opencv.imgproc.Imgproc.MORPH_CLOSE, kernel)
          org.opencv.imgproc.Imgproc.GaussianBlur(small, small, org.opencv.core.Size(0.0, 0.0), k / 2.0)
          // Areas much darker than the brightest paper are pictures or a dark
          // background, not shadow, so the correction stops short of them.
          val peak = org.opencv.core.Core.minMaxLoc(small).maxVal
          org.opencv.core.Core.max(small, org.opencv.core.Scalar(maxOf(peak * 0.6, 48.0)), small)
          org.opencv.imgproc.Imgproc.resize(small, paper, light.size(), 0.0, 0.0, org.opencv.imgproc.Imgproc.INTER_LINEAR)
          // Lightness relative to the paper, with the paper brought near white.
          org.opencv.core.Core.divide(light, paper, light, minOf(242.0, peak * 2))
          light.convertTo(light, -1, 1.15, -22.0)
          org.opencv.core.Core.merge(channels, lab)
          org.opencv.imgproc.Imgproc.cvtColor(lab, lab, org.opencv.imgproc.Imgproc.COLOR_Lab2RGB)
          org.opencv.imgproc.Imgproc.cvtColor(lab, rgba, org.opencv.imgproc.Imgproc.COLOR_RGB2RGBA)
          val out = Bitmap.createBitmap(input.width, input.height, Bitmap.Config.ARGB_8888)
          org.opencv.android.Utils.matToBitmap(rgba, out)
          out
        } finally {
          channels.forEach { it.release() }; kernel?.release()
          paper.release(); small.release(); lab.release(); rgba.release()
        }
      }
      "light" -> withMatrix(floatArrayOf(1.08f,0f,0f,0f,22f, 0f,1.08f,0f,0f,22f, 0f,0f,1.08f,0f,22f, 0f,0f,0f,1f,0f))
      "gray" -> {
        // Luma weights, then contrast 1.12 around mid grey.
        val c = 1.12f; val o = 128f * (1 - c)
        val r = 0.299f * c; val g = 0.587f * c; val b = 0.114f * c
        withMatrix(floatArrayOf(r,g,b,0f,o, r,g,b,0f,o, r,g,b,0f,o, 0f,0f,0f,1f,0f))
      }
      "color" -> {
        check(org.opencv.android.OpenCVLoader.initLocal())
        val rgba = org.opencv.core.Mat(); org.opencv.android.Utils.bitmapToMat(input, rgba)
        val lab = org.opencv.core.Mat()
        org.opencv.imgproc.Imgproc.cvtColor(rgba, lab, org.opencv.imgproc.Imgproc.COLOR_RGBA2RGB)
        org.opencv.imgproc.Imgproc.cvtColor(lab, lab, org.opencv.imgproc.Imgproc.COLOR_RGB2Lab)
        val channels = ArrayList<org.opencv.core.Mat>(); org.opencv.core.Core.split(lab, channels)
        val clahe = org.opencv.imgproc.Imgproc.createCLAHE(2.4, org.opencv.core.Size(8.0, 8.0))
        clahe.apply(channels[0], channels[0])
        org.opencv.core.Core.merge(channels, lab)
        org.opencv.imgproc.Imgproc.cvtColor(lab, lab, org.opencv.imgproc.Imgproc.COLOR_Lab2RGB)
        org.opencv.imgproc.Imgproc.cvtColor(lab, rgba, org.opencv.imgproc.Imgproc.COLOR_RGB2RGBA)
        val mid = Bitmap.createBitmap(input.width, input.height, Bitmap.Config.ARGB_8888)
        org.opencv.android.Utils.matToBitmap(rgba, mid)
        channels.forEach { it.release() }; lab.release(); rgba.release()
        // Saturation 1.25 with contrast 1.08.
        val s = 1.25f; val c = 1.08f; val o = 128f * (1 - c)
        val lr = 0.299f; val lg = 0.587f; val lb = 0.114f
        val m = floatArrayOf(
          c*((1-s)*lr+s), c*((1-s)*lg),   c*((1-s)*lb),   0f, o,
          c*((1-s)*lr),   c*((1-s)*lg+s), c*((1-s)*lb),   0f, o,
          c*((1-s)*lr),   c*((1-s)*lg),   c*((1-s)*lb+s), 0f, o,
          0f, 0f, 0f, 1f, 0f)
        val out = Bitmap.createBitmap(mid.width, mid.height, Bitmap.Config.ARGB_8888)
        Canvas(out).drawBitmap(mid, 0f, 0f, Paint().apply { colorFilter = ColorMatrixColorFilter(ColorMatrix(m)) })
        mid.recycle()
        out
      }
      "bw" -> {
        check(org.opencv.android.OpenCVLoader.initLocal())
        val rgba = org.opencv.core.Mat(); org.opencv.android.Utils.bitmapToMat(input, rgba)
        val gray = org.opencv.core.Mat()
        org.opencv.imgproc.Imgproc.cvtColor(rgba, gray, org.opencv.imgproc.Imgproc.COLOR_RGBA2GRAY)
        // Block size scales with the page so the threshold follows lighting,
        // not letter shapes; the offset keeps thin strokes from filling in.
        val block = (maxOf(input.width, input.height) / 40).coerceAtLeast(15) or 1
        org.opencv.imgproc.Imgproc.adaptiveThreshold(gray, gray, 255.0, org.opencv.imgproc.Imgproc.ADAPTIVE_THRESH_GAUSSIAN_C, org.opencv.imgproc.Imgproc.THRESH_BINARY, block, 12.0)
        org.opencv.imgproc.Imgproc.cvtColor(gray, rgba, org.opencv.imgproc.Imgproc.COLOR_GRAY2RGBA)
        val out = Bitmap.createBitmap(input.width, input.height, Bitmap.Config.ARGB_8888)
        org.opencv.android.Utils.matToBitmap(rgba, out)
        gray.release(); rgba.release()
        out
      }
      else -> input
    }
  }
  fun save(bitmap: Bitmap): String {
    val output = File(job, "${UUID.randomUUID()}.jpg")
    output.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 95, it)) }
    return Uri.fromFile(output).toString()
  }
  fun detect(uri: String): JSONObject {
    check(org.opencv.android.OpenCVLoader.initLocal())
    val bitmap=load(uri,2000)
    val rgba=org.opencv.core.Mat();val gray=org.opencv.core.Mat()
    try {
      org.opencv.android.Utils.bitmapToMat(bitmap,rgba)
      org.opencv.imgproc.Imgproc.cvtColor(rgba,gray,org.opencv.imgproc.Imgproc.COLOR_RGBA2GRAY)
      val detector=DocumentDetector()
      val page=try{detector.detect(gray,null,1600)}finally{detector.close()}
      val result=JSONObject().put("confidence",page?.confidence?:0.0)
      if(page!=null && page.confidence>=.70)result.put("corners",JSONArray(page.corners.flatMap{listOf(it.x,it.y)}))
      return result
    }finally{bitmap.recycle();rgba.release();gray.release()}
  }
  fun quality(uri: String): JSONObject {
    val b = load(uri, 600)
    try {
      val w = b.width; val h = b.height; val pixels = IntArray(w * h); b.getPixels(pixels, 0, w, 0, 0, w, h)
      fun gray(index: Int): Double { val c = pixels[index]; return Color.red(c) * .299 + Color.green(c) * .587 + Color.blue(c) * .114 }
      var sum = 0.0; var square = 0.0; var bright = 0; var dark = 0; var count = 0; var edgeInk = 0; var edgeCount = 0
      for (y in 1 until h - 1) for (x in 1 until w - 1) {
        val i = y * w + x; val g = gray(i)
        val lap = gray(i - 1) + gray(i + 1) + gray(i - w) + gray(i + w) - 4 * g
        sum += lap; square += lap * lap; count++
        if (g > 250) bright++
        if (g < 45) dark++
        if (x < w * .025 || x > w * .975 || y < h * .025 || y > h * .975) { edgeCount++; if (g < 90) edgeInk++ }
      }
      val variance = if (count > 0) square / count - (sum / count).pow(2) else 0.0
      val issues = JSONArray()
      if (variance < 65) issues.put("Possible blur or low detail. Hold steady and tap to focus before retaking.")
      if (bright > count * .45) issues.put("Large bright areas. Check for glare or washed-out text; white paper can also cause this warning.")
      if (dark > count * .35) issues.put("The page looks dark. Add even lighting and avoid casting a shadow.")
      if (edgeCount > 0 && edgeInk > edgeCount * .18) issues.put("Content may touch the frame. Check that all page edges are visible.")
      return JSONObject().put("issues", issues).put("sharpness", variance).put("heuristic", true)
    } finally { b.recycle() }
  }
  private fun prepareEditBitmap(args: JSONObject, edge: Int): Bitmap {
    var source = load(args.getString("uri"), edge)
    try {
      val rotation = args.optInt("rotation", 0)
      require(rotation in 0..270 && rotation % 90 == 0)
      if (rotation != 0) {
        val matrix = Matrix().apply { postRotate(rotation.toFloat()) }
        val rotated = Bitmap.createBitmap(source, 0, 0, source.width, source.height, matrix, true)
        if (rotated !== source) { source.recycle(); source = rotated }
      }
      val points = args.optJSONArray("corners")
      if (points != null) {
        require(points.length() == 8)
        val src = FloatArray(8) { i -> val value = points.getDouble(i); require(value.isFinite() && value in 0.0..1.0); (value * if (i % 2 == 0) source.width else source.height).toFloat() }
        fun length(a: Int, b: Int) = hypot((src[a] - src[b]).toDouble(), (src[a + 1] - src[b + 1]).toDouble())
        val width = maxOf(length(0, 2), length(6, 4)).toInt().coerceAtLeast(32)
        val height = maxOf(length(0, 6), length(2, 4)).toInt().coerceAtLeast(32)
        val transform = Matrix(); require(transform.setPolyToPoly(src, 0, floatArrayOf(0f, 0f, width.toFloat(), 0f, width.toFloat(), height.toFloat(), 0f, height.toFloat()), 0, 4))
        val cropped = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        try {
          Canvas(cropped).apply { drawColor(Color.WHITE); drawBitmap(source, transform, Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)) }
          return cropped
        } catch (error: Throwable) {
          cropped.recycle()
          throw error
        }
      }
      return requireNotNull(source.copy(Bitmap.Config.ARGB_8888, true))
    } finally { source.recycle() }
  }

  private fun adjustedValue(args: JSONObject, key: String, fallback: Double, minimum: Double): Double =
    args.optDouble(key, fallback).takeIf { it.isFinite() }?.coerceIn(minimum, 1.0) ?: fallback

  private fun enhanceBitmap(input: Bitmap, filter: String, args: JSONObject): Bitmap {
    val strength = adjustedValue(args, "strength", 1.0, 0.0)
    val brightness = adjustedValue(args, "brightness", 0.0, -1.0)
    val contrast = adjustedValue(args, "contrast", 0.0, -1.0)
    var bitmap = if (strength > 0) applyFilter(input, filter) else input
    try {
      if (bitmap !== input && strength < 1) {
        val full = bitmap
        bitmap = requireNotNull(input.copy(Bitmap.Config.ARGB_8888, true))
        try {
          Canvas(bitmap).drawBitmap(full, 0f, 0f, Paint().apply { alpha = (strength * 255).roundToInt() })
        } finally { full.recycle() }
      }
      if (brightness == 0.0 && contrast == 0.0) return bitmap
      val gain = (1 + contrast * 0.5).toFloat()
      val offset = (128 * (1 - gain) + brightness * 72).toFloat()
      val matrix = ColorMatrix(floatArrayOf(gain,0f,0f,0f,offset, 0f,gain,0f,0f,offset, 0f,0f,gain,0f,offset, 0f,0f,0f,1f,0f))
      val output = Bitmap.createBitmap(input.width, input.height, Bitmap.Config.ARGB_8888)
      try {
        Canvas(output).drawBitmap(bitmap, 0f, 0f, Paint().apply { colorFilter = ColorMatrixColorFilter(matrix) })
      } catch (error: Throwable) {
        output.recycle()
        throw error
      }
      if (bitmap !== input) bitmap.recycle()
      return output
    } catch (error: Throwable) {
      if (bitmap !== input && !bitmap.isRecycled) bitmap.recycle()
      throw error
    }
  }

  fun editPreviews(args: JSONObject, checkpoint: () -> Unit): JSONObject {
    val filters = args.getJSONArray("filters")
    require(filters.length() in 1..6)
    val base = prepareEditBitmap(args, args.optInt("maxEdge", 180).coerceIn(72, 480))
    try {
      val previews = JSONArray()
      for (index in 0 until filters.length()) {
        checkpoint()
        val filtered = enhanceBitmap(base, filters.getString(index), args)
        try { previews.put(save(filtered)) } finally { if (filtered !== base) filtered.recycle() }
      }
      return JSONObject().put("uris", previews)
    } finally { base.recycle() }
  }

  fun edit(args: JSONObject): JSONObject {
    val base = prepareEditBitmap(args, args.optInt("maxEdge", 2600).coerceIn(72, 2600))
    try {
      // Keep the older boolean enhancement option for existing callers.
      val filter = args.optString("filter", if (args.optBoolean("enhance", false)) "auto" else "none")
      val bitmap = enhanceBitmap(base, filter, args)
      try {
        val regions = args.optJSONArray("redactions") ?: JSONArray()
        val canvas = Canvas(bitmap); val paint = Paint().apply { color = Color.BLACK; isAntiAlias = false }
        for (i in 0 until regions.length()) {
          val r = regions.getJSONArray(i); require(r.length() == 4)
          val x = r.getDouble(0); val y = r.getDouble(1); val w = r.getDouble(2); val h = r.getDouble(3)
          require(listOf(x,y,w,h).all { it.isFinite() } && x >= 0 && y >= 0 && w > 0 && h > 0 && x+w <= 1.001 && y+h <= 1.001)
          // Expand two pixels to cover readable boundary pixels.
          canvas.drawRect((x*bitmap.width-2).toFloat(), (y*bitmap.height-2).toFloat(), ((x+w)*bitmap.width+2).toFloat(), ((y+h)*bitmap.height+2).toFloat(), paint)
        }
        return JSONObject().put("uri", save(bitmap)).put("width", bitmap.width).put("height", bitmap.height)
      } finally { if (bitmap !== base) bitmap.recycle() }
    } finally { base.recycle() }
  }
  fun book(args: JSONObject): JSONObject {
    val b = load(args.getString("uri"), 2600)
    val outputs = JSONArray()
    try {
      val split = args.optDouble("split", .5); require(split in .2.. .8)
      val curve = args.optDouble("curve", 0.0); require(curve in -.18.. .18)
      val divider = (b.width * split).toInt()
      for ((side, range) in listOf(0 to divider, divider to b.width).withIndex()) {
        val width = range.second - range.first
        val page = Bitmap.createBitmap(width, b.height, Bitmap.Config.ARGB_8888)
        try {
          // Manual vertical bow correction; the user previews and adjusts the curve.
          val row = IntArray(width)
          for (y in 0 until b.height) {
            for (x in 0 until width) {
              val nearSpine = if (side == 0) x.toDouble()/width else 1-x.toDouble()/width
              val bow = curve * b.height * nearSpine.pow(2) * sin(PI*y/b.height)
              val sy = (y + bow).roundToInt()
              row[x] = if (sy in 0 until b.height) b.getPixel(range.first+x, sy) else Color.WHITE
            }
            page.setPixels(row, 0, width, 0, y, width, 1)
          }
          outputs.put(save(page))
        } finally { page.recycle() }
      }
      if (args.optBoolean("rtl", false)) return JSONObject().put("uris", JSONArray().put(outputs.getString(1)).put(outputs.getString(0)))
      return JSONObject().put("uris", outputs)
    } finally { b.recycle() }
  }
  fun compare(args: JSONObject): JSONObject {
    val a = load(args.getString("first"), 1200); val originalB = load(args.getString("second"), 1200)
    val b = Bitmap.createScaledBitmap(originalB, a.width, a.height, true)
    val output = a.copy(Bitmap.Config.ARGB_8888, true)
    try {
      var changed = 0
      val row = IntArray(a.width)
      for (y in 0 until a.height) {
        for (x in 0 until a.width) {
          val c = a.getPixel(x,y); val d = b.getPixel(x,y)
          val delta = (abs(Color.red(c)-Color.red(d))+abs(Color.green(c)-Color.green(d))+abs(Color.blue(c)-Color.blue(d))) / 3
          if (delta > 45) { row[x] = Color.rgb(230, 70, 90); changed++ } else { val g = (Color.red(c)+Color.green(c)+Color.blue(c))/3; row[x] = Color.rgb(g,g,g) }
        }
        output.setPixels(row, 0, a.width, 0, y, a.width, 1)
      }
      return JSONObject().put("uri", save(output)).put("changedPercent", changed*100.0/(a.width*a.height))
    } finally { a.recycle(); b.recycle(); if (b !== originalB) originalB.recycle(); output.recycle() }
  }
  fun reportPage(args: JSONObject): JSONObject {
    val lines = args.getJSONArray("lines"); require(lines.length() <= 38)
    val bitmap = Bitmap.createBitmap(1240, 1754, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(bitmap); canvas.drawColor(Color.WHITE)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(6,26,64); textSize = 26f; typeface = Typeface.create("sans-serif", Typeface.NORMAL) }
      for (i in 0 until lines.length()) canvas.drawText(lines.getString(i).take(85), 60f, 90f + i*42, paint)
      return JSONObject().put("uri", save(bitmap))
    } finally { bitmap.recycle() }
  }
}
