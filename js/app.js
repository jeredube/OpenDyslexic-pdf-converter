import * as pdfjsLib from "../vendor/pdfjs/pdf.min.mjs";
import { convertPdf, ConversionError } from "./converter.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "../vendor/pdfjs/pdf.worker.min.mjs",
  import.meta.url
).href;

const fileInput = document.getElementById("pdf-file");
const convertButton = document.getElementById("convert");
const downloadLink = document.getElementById("download");
const statusEl = document.getElementById("status");
const fileNameEl = document.getElementById("file-name");

let selectedFile = null;
let downloadUrl = null;

function setStatus(message, kind = "info") {
  statusEl.textContent = message;
  statusEl.dataset.kind = kind;
}

function resetDownload() {
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
  downloadLink.hidden = true;
  downloadLink.removeAttribute("href");
}

fileInput.addEventListener("change", () => {
  selectedFile = fileInput.files?.[0] || null;
  resetDownload();
  convertButton.disabled = !selectedFile;
  fileNameEl.textContent = selectedFile ? selectedFile.name : "No file chosen";
  setStatus(
    selectedFile
      ? "Ready to convert this file in your browser."
      : "Choose a PDF to convert."
  );
});

convertButton.addEventListener("click", async () => {
  if (!selectedFile) return;
  convertButton.disabled = true;
  resetDownload();
  setStatus("Starting conversion…");
  try {
    const result = await convertPdf(selectedFile, pdfjsLib, (message) => {
      setStatus(message);
    });
    downloadUrl = URL.createObjectURL(
      new Blob([result.bytes], { type: "application/pdf" })
    );
    downloadLink.href = downloadUrl;
    downloadLink.download = result.filename;
    downloadLink.hidden = false;
    setStatus(
      "Conversion finished. Download the new PDF. Line breaks and spacing can change because OpenDyslexic is wider than most fonts.",
      "success"
    );
  } catch (error) {
    const message =
      error instanceof ConversionError
        ? error.message
        : "Conversion failed. Try another unencrypted PDF with extractable text.";
    setStatus(message, "error");
  } finally {
    convertButton.disabled = !selectedFile;
  }
});
