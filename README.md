# OpenDyslexic PDF converter

A static Chrome page that converts an unencrypted text PDF so extractable Latin text is drawn in OpenDyslexic. Conversion stays in the browser.

## Use

Serve this folder over HTTP, then open `index.html` in Chrome:

```sh
python3 -m http.server 8080
```

Choose a PDF, convert it, and download the result. Opening the page as a `file://` URL will not work, because the converter loads fonts and PDF.js worker files.

## What v1 does

- Keeps page size, images, and non-text drawing
- Hides the original text painting
- Draws OpenDyslexic at the original text origins
- Keeps the original font size when a run still fits; otherwise tightens or shrinks only that run

Line breaks and spacing can change. OpenDyslexic is wider than most fonts.

## What v1 refuses

- Encrypted or password-protected PDFs
- Scanned or image-only PDFs
- PDFs with no extractable text
- Text with characters outside Latin, or missing from OpenDyslexic

## Fonts

The bundled OpenDyslexic fonts come from the official SIL-OFL release. See [OFL.txt](./OFL.txt). The fonts are not MIT licensed.

## Limits

This tool does not keep every original detail. Digital signatures, form-field appearances, tagged structure, text stored as outlines or pixels, and original font metrics will not stay the same.
