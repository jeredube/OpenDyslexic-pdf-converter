# OpenDyslexic PDF converter

A static Chrome page that converts an unencrypted text PDF so extractable text is drawn in OpenDyslexic. Conversion stays in the browser. The bundled fonts cover Latin, Greek, and common math symbols used in documents such as lab handouts.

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
- Leaves TeX math symbol fonts, such as CMMI, CMSY, CMEX, and TeX-vect, in their original form so formulas and vector arrows stay in place
- Converts Greek and other characters that the bundled OpenDyslexic fonts can draw

Line breaks and spacing can change. OpenDyslexic is wider than most fonts.

## What v1 refuses

- Encrypted or password-protected PDFs
- Scanned or image-only PDFs
- PDFs with no extractable text
- Text with characters missing from OpenDyslexic

## Fonts

The bundled OpenDyslexic fonts come from the official SIL-OFL release. See [OFL.txt](./OFL.txt). The fonts are not MIT licensed.

## Limits

This tool does not keep every original detail. Digital signatures, form-field appearances, tagged structure, text stored as outlines or pixels, and original font metrics will not stay the same. OpenDyslexic is wider than Computer Modern, so some runs are tightened or shrunk to stay near their original positions.
