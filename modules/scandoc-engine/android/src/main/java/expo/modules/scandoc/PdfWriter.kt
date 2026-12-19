package expo.modules.scandoc

import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Image-only PDF. Streams a single JPEG at a time; no source text, EXIF, or attachments survive. */
object PdfWriter {
  data class Page(val jpeg: File, val width: Int, val height: Int)

  /**
   * Paper and margins in PDF points (1/72 inch). A named size turns sideways
   * for a landscape image; "fit" makes each page the shape of its image, so
   * nothing but the margin surrounds it.
   */
  data class Layout(val size: String = "a4", val margin: Double = 0.0) {
    init { require(size == "fit" || size in SIZES); require(margin.isFinite() && margin in 0.0..MAX_MARGIN) }
    fun paper(imageWidth: Int, imageHeight: Int): Pair<Double, Double> {
      val landscape = imageWidth > imageHeight
      val named = SIZES[size]
      if (named != null) return if (landscape) named.second to named.first else named
      // The short side is A4's width; the long side follows the image.
      val short = 595.0; val inner = short - 2 * margin
      val ratio = maxOf(imageWidth, imageHeight).toDouble() / minOf(imageWidth, imageHeight)
      val long = (inner * ratio + 2 * margin).coerceAtMost(MAX_SIDE)
      return if (landscape) long to short else short to long
    }
  }
  val SIZES = mapOf("a4" to (595.0 to 842.0), "letter" to (612.0 to 792.0), "legal" to (612.0 to 1008.0), "a5" to (420.0 to 595.0))
  const val MAX_MARGIN = 72.0
  // Acrobat refuses pages longer than 200 inches.
  private const val MAX_SIDE = 14400.0
  const val MAX_PASSWORD = 32

  /** Passwords are limited to printable ASCII so every reader encodes them the same way. */
  fun validPassword(value: String) = value.length in 1..MAX_PASSWORD && value.all { it.code in 32..126 }

  fun write(output: File, count: Int, pageAt: (Int) -> Page, progress: (Int) -> Unit, layout: Layout = Layout(), password: String? = null) {
    val lock = password?.let { require(validPassword(it)); Encryption(it) }
    RandomAccessFile(output, "rw").use { out ->
      out.setLength(0)
      fun text(value: String) { out.write(value.toByteArray(Charsets.US_ASCII)) }
      // Catalog, page tree, three objects per page, then the encryption dictionary.
      val encryptId = 3 + count * 3
      val offsets = LongArray(encryptId + if (lock != null) 1 else 0)
      fun obj(id: Int, value: String) { offsets[id] = out.filePointer; text("$id 0 obj\n$value\nendobj\n") }
      // AES needs 1.6; an unprotected file stays 1.4 for the oldest readers.
      text(if (lock != null) "%PDF-1.6\n" else "%PDF-1.4\n")
      obj(1, "<< /Type /Catalog /Pages 2 0 R >>")
      obj(2, "<< /Type /Pages /Count $count /Kids [${(0 until count).joinToString(" ") { "${3 + it * 3} 0 R" }}] >>")
      val buffer = ByteArray(65536)
      for (index in 0 until count) {
        val page = pageAt(index); val id = 3 + index * 3
        val (width, height) = layout.paper(page.width, page.height)
        val scale = minOf((width - 2 * layout.margin) / page.width, (height - 2 * layout.margin) / page.height)
        val w = page.width * scale; val h = page.height * scale
        val content = String.format(Locale.US, "q %.3f 0 0 %.3f %.3f %.3f cm /Im0 Do Q\n", w, h, (width - w) / 2, (height - h) / 2).toByteArray(Charsets.US_ASCII)
        obj(id, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(width)} ${number(height)}] /Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>")
        offsets[id + 1] = out.filePointer
        val length = lock?.length(page.jpeg.length()) ?: page.jpeg.length()
        text("${id + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length $length >>\nstream\n")
        val cipher = lock?.cipher(id + 1)?.also { out.write(it.iv) }
        page.jpeg.inputStream().use { input ->
          while (true) {
            val read = input.read(buffer); if (read < 0) break
            if (cipher == null) out.write(buffer, 0, read) else cipher.update(buffer, 0, read)?.let { out.write(it) }
          }
        }
        cipher?.doFinal()?.let { out.write(it) }
        text("\nendstream\nendobj\n")
        val stream = lock?.cipher(id + 2)?.let { it.iv + it.doFinal(content) } ?: content
        offsets[id + 2] = out.filePointer
        text("${id + 2} 0 obj\n<< /Length ${stream.size} >>\nstream\n"); out.write(stream); text("${if (lock != null) "\n" else ""}endstream\nendobj\n")
        progress(index + 1)
      }
      if (lock != null) obj(encryptId, "<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /Type /CryptFilter /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF /O <${hex(lock.owner)}> /U <${hex(lock.user)}> /P $PERMISSIONS >>")
      val xref = out.filePointer
      text("xref\n0 ${offsets.size}\n0000000000 65535 f \n")
      for (index in 1 until offsets.size) text(String.format(Locale.US, "%010d 00000 n \n", offsets[index]))
      val protection = if (lock != null) " /Encrypt $encryptId 0 R /ID [<${hex(lock.id)}> <${hex(lock.id)}>]" else ""
      text("trailer\n<< /Size ${offsets.size} /Root 1 0 R$protection >>\nstartxref\n$xref\n%%EOF\n")
    }
  }

  private fun number(value: Double) = if (value == Math.rint(value)) value.toLong().toString() else String.format(Locale.US, "%.2f", value)
  private fun hex(bytes: ByteArray) = bytes.joinToString("") { String.format(Locale.US, "%02X", it.toInt() and 0xFF) }

  // Everything is allowed once the file is open: the password is the only
  // gate. (Bits 1-2 must be clear and the reserved high bits set.)
  private const val PERMISSIONS = -4

  /**
   * The PDF standard security handler, revision 4: one password opens the
   * file, and every stream is AES-128 in CBC mode under its own key (PDF
   * 32000-1, 7.6). Readers since Acrobat 7 open it. The password check values
   * are the standard's own MD5/RC4 construction, which is why RC4 appears
   * here although no page data is ever encrypted with it.
   */
  private class Encryption(password: String) {
    private val random = SecureRandom()
    val id = ByteArray(16).also { random.nextBytes(it) }
    val owner: ByteArray
    val user: ByteArray
    private val key: ByteArray

    class Stream(private val cipher: Cipher, val iv: ByteArray) {
      fun update(bytes: ByteArray, offset: Int, length: Int): ByteArray? = cipher.update(bytes, offset, length)
      fun doFinal(): ByteArray = cipher.doFinal()
      fun doFinal(bytes: ByteArray): ByteArray = cipher.doFinal(bytes)
    }

    init {
      val padded = (password.toByteArray(Charsets.ISO_8859_1) + PADDING).copyOf(32)
      // Owner entry (algorithm 3). The owner password is the same password.
      var digest = md5(padded); repeat(50) { digest = md5(digest) }
      var entry = rc4(digest, padded)
      for (round in 1..19) entry = rc4(mixed(digest, round), entry)
      owner = entry
      // File key (algorithm 2).
      val permissions = ByteArray(4) { (PERMISSIONS shr (8 * it)).toByte() }
      var hash = md5(padded, owner, permissions, id); repeat(50) { hash = md5(hash) }
      key = hash
      // User entry (algorithm 5).
      entry = rc4(key, md5(PADDING, id))
      for (round in 1..19) entry = rc4(mixed(key, round), entry)
      user = entry + ByteArray(16)
    }

    /** Bytes a stream occupies once encrypted: the IV, then the data padded to a whole block. */
    fun length(plain: Long) = 16 + (plain / 16 + 1) * 16

    fun cipher(objectId: Int): Stream {
      val objectKey = md5(key, byteArrayOf(objectId.toByte(), (objectId shr 8).toByte(), (objectId shr 16).toByte(), 0, 0), SALT)
      val iv = ByteArray(16).also { random.nextBytes(it) }
      val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
      cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(objectKey, "AES"), IvParameterSpec(iv))
      return Stream(cipher, iv)
    }

    private fun mixed(base: ByteArray, round: Int) = ByteArray(base.size) { (base[it].toInt() xor round).toByte() }
    private fun md5(vararg parts: ByteArray): ByteArray = MessageDigest.getInstance("MD5").run { parts.forEach { update(it) }; digest() }
    private fun rc4(key: ByteArray, data: ByteArray): ByteArray {
      val state = IntArray(256) { it }
      var j = 0
      for (i in 0 until 256) { j = (j + state[i] + (key[i % key.size].toInt() and 0xFF)) and 0xFF; val t = state[i]; state[i] = state[j]; state[j] = t }
      var a = 0; var b = 0
      return ByteArray(data.size) { index ->
        a = (a + 1) and 0xFF; b = (b + state[a]) and 0xFF
        val t = state[a]; state[a] = state[b]; state[b] = t
        (data[index].toInt() xor state[(state[a] + state[b]) and 0xFF]).toByte()
      }
    }

    companion object {
      private val SALT = byteArrayOf(0x73, 0x41, 0x6C, 0x54)
      private val PADDING = intArrayOf(
        0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
        0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A,
      ).map { it.toByte() }.toByteArray()
    }
  }
}
