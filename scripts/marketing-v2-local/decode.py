"""Isolated candidate. Decode only the three permitted raster formats, return clean PNG."""
import io
import resource
import sys
import warnings
from PIL import Image, ImageFile

LIMIT = 2 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 291600
ImageFile.LOAD_TRUNCATED_IMAGES = False
warnings.simplefilter("error", Image.DecompressionBombWarning)
resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))
resource.setrlimit(resource.RLIMIT_CPU, (4, 4))

def main():
    width, height = int(sys.argv[1]), int(sys.argv[2])
    expected = {"image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP"}[sys.argv[3]]
    data = sys.stdin.buffer.read(LIMIT + 1)
    if not 0 < len(data) <= LIMIT or (width, height) not in {
        (970, 250), (640, 200), (728, 90), (320, 100), (300, 250), (720, 405)
    }:
        raise ValueError("invalid input")
    with Image.open(io.BytesIO(data), formats=[expected]) as im:
        if im.format != expected or im.size != (width, height) or getattr(im, "n_frames", 1) != 1:
            raise ValueError("format, dimensions or animation")
        im.verify()
    with Image.open(io.BytesIO(data), formats=[expected]) as im:
        if im.getexif().get(274, 1) != 1:
            raise ValueError("orientation must be normalized before upload")
        im.load()
        # Rebuild the image from pixels; do not carry ICC, EXIF, text, or other metadata.
        pixels = im.convert("RGBA")
        clean = Image.frombytes("RGBA", pixels.size, pixels.tobytes())
        out = io.BytesIO()
        clean.save(out, format="PNG", compress_level=6)
        result = out.getvalue()
        if not 0 < len(result) <= LIMIT:
            raise ValueError("output limit")
        sys.stdout.buffer.write(result)

if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Never emit untrusted image metadata, file contents, or traceback to logs.
        sys.exit(2)
