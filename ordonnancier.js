'use strict';

const $ = id => document.getElementById(id);
const fields = ['kind', 'patient', 'date', 'content'];
const dialog = $('preview');
const pad = $('signaturepad');
const ink = pad.getContext('2d');
const width = 1191;
const height = 1684;
const left = 76;
const right = width - left;
const encoder = new TextEncoder();
let revision = 0;
let documentPDF = null;
let signaturePointer = null;

function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

function status(text) {
  $(dialog.open ? 'previewstatus' : 'status').textContent = text;
}

function clearSignature() {
  signaturePointer = null;
  ink.clearRect(0, 0, pad.width, pad.height);
  $('applysignature').disabled = true;
}

function invalidatePDF() {
  revision++;
  if (documentPDF) URL.revokeObjectURL(documentPDF.url);
  documentPDF = null;
  if (dialog.open) dialog.close();
  $('pdfpages').replaceChildren();
  $('savepdf').removeAttribute('href');
  $('nativepdf').removeAttribute('href');
  $('sharepdf').hidden = true;
  $('openpdf').hidden = true;
  clearSignature();
  status('');
}

for (const id of fields) $(id).addEventListener('input', invalidatePDF);
$('kind').addEventListener('change', invalidatePDF);
$('date').value = today();
$('reset').onclick = () => {
  if (($('patient').value || $('content').value) && !confirm('Effacer le document en cours ?')) return;
  $('patient').value = '';
  $('content').value = '';
  $('date').value = today();
  $('kind').selectedIndex = 0;
  invalidatePDF();
  $('patient').focus();
};
$('paste').onclick = async () => {
  const currentRevision = revision;
  const field = $('content');
  try {
    const text = await navigator.clipboard.readText();
    if (revision !== currentRevision) return;
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
    invalidatePDF();
    field.focus();
  } catch {
    field.focus();
    status('Maintiens le doigt dans la zone de texte, puis touche Coller.');
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('content').value);
    status('Texte copié.');
  } catch {
    $('content').select();
    status('Utilise Copier dans le menu de sélection.');
  }
};

function waitForImage(image) {
  if (image.complete) {
    return image.naturalWidth ? Promise.resolve() : Promise.reject(new Error('Image indisponible.'));
  }
  return new Promise((resolve, reject) => {
    image.addEventListener('load', resolve, {once: true});
    image.addEventListener('error', () => reject(new Error('Image indisponible.')), {once: true});
  });
}

function wrap(ctx, text) {
  const lines = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(\s+)/u)) {
      if (ctx.measureText(line + word).width <= right - left) {
        line += word;
        continue;
      }
      if (line.trim()) lines.push(line.trimEnd());
      line = '';
      for (const character of word.trimStart()) {
        if (ctx.measureText(line + character).width > right - left && line) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function renderPages(data, header, footer) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', {alpha: false});
  const imageWidth = right - left;
  const pages = [];
  ctx.font = 'bold 28px Arial';
  const lines = wrap(ctx, data.patient).map(text => ({text, bold: true}));
  ctx.font = '28px Arial';
  lines.push({text: '', bold: false});
  for (const text of wrap(ctx, data.content)) lines.push({text, bold: false});

  const linesPerPage = 18;
  for (let first = 0; first < lines.length; first += linesPerPage) {
    const last = first + linesPerPage >= lines.length;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(header, left, 48, imageWidth, imageWidth * header.naturalHeight / header.naturalWidth);
    ctx.fillStyle = 'black';
    ctx.font = 'bold 34px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(data.kind, width / 2, 500);
    ctx.font = '26px Arial';
    ctx.textAlign = 'right';
    ctx.fillText('Nice, le ' + data.date.split('-').reverse().join('/'), right, 550);
    ctx.textAlign = 'left';
    lines.slice(first, first + linesPerPage).forEach(({text, bold}, index) => {
      ctx.font = bold ? 'bold 28px Arial' : '28px Arial';
      ctx.fillText(text, left, 610 + index * 40);
    });
    if (last) {
      ctx.font = '22px Arial';
      ctx.textAlign = 'right';
      ctx.fillText('Signature du Dr Maxime Zakaria :', right, 1375);
    }
    ctx.drawImage(footer, left, 1500, imageWidth, imageWidth * footer.naturalHeight / footer.naturalWidth);
    ctx.font = '18px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(String(pages.length + 1), width / 2, 1660);
    pages.push(canvas.toDataURL('image/jpeg', 0.96));
  }
  return {pages, canvas};
}

function makePDF(pages) {
  const chunks = [];
  const offsets = [0];
  let length = 0;
  function add(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(number, body, stream) {
    offsets[number] = length;
    add(number + ' 0 obj\n' + body);
    if (stream) {
      add('\nstream\n');
      add(stream);
      add('\nendstream');
    }
    add('\nendobj\n');
  }
  add('%PDF-1.4\n');
  add(new Uint8Array([37, 226, 227, 207, 211, 10]));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' +
    pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
  pages.forEach((source, i) => {
    const number = 3 + i * 3;
    const jpeg = Uint8Array.from(atob(source.split(',')[1]), c => c.charCodeAt(0));
    object(number, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] ' +
      '/Resources << /XObject << /Im ' + (number + 1) + ' 0 R >> >> /Contents ' + (number + 2) + ' 0 R >>');
    object(number + 1, '<< /Type /XObject /Subtype /Image /Width ' + width + ' /Height ' + height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpeg.length + ' >>', jpeg);
    const instructions = encoder.encode('q 595.28 0 0 841.89 0 0 cm /Im Do Q\n');
    object(number + 2, '<< /Length ' + instructions.length + ' >>', instructions);
  });
  const xref = length;
  add('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) add(String(offset).padStart(10, '0') + ' 00000 n \n');
  add('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(chunks, {type: 'application/pdf'});
}

function displayPDF(pages, canvas, date, signed = false) {
  const blob = makePDF(pages);
  const filename = 'Document_medical_' + date + (signed ? '_signe' : '') + '.pdf';
  const url = URL.createObjectURL(blob);
  if (documentPDF) URL.revokeObjectURL(documentPDF.url);
  documentPDF = {pages, canvas, date, signed, blob, filename, url};
  $('savepdf').href = url;
  $('nativepdf').href = url;
  $('savepdf').download = filename;
  $('sharepdf').hidden = false;
  $('openpdf').hidden = false;
  $('signcontrols').hidden = signed;
  if (dialog.open) renderPreview();
}

function renderPreview() {
  $('pdfpages').replaceChildren(...documentPDF.pages.map((source, index) => {
    const image = new Image();
    image.src = source;
    image.alt = 'Page ' + (index + 1);
    return image;
  }));
}

$('print').onclick = async () => {
  if (documentPDF?.signed) {
    openPDF();
    return;
  }
  const data = Object.fromEntries(fields.map(id => [id, $(id).value]));
  if (!data.patient.trim() || !data.content.trim() || !data.date) {
    status('Renseigne le patient, la date et le texte.');
    return;
  }
  invalidatePDF();
  const currentRevision = revision;
  $('print').disabled = true;
  try {
    const header = document.querySelector('.paperheader');
    const footer = document.querySelector('.paperfooter');
    await Promise.all([waitForImage(header), waitForImage(footer)]);
    if (revision !== currentRevision) return;
    const {pages, canvas} = renderPages(data, header, footer);
    displayPDF(pages, canvas, data.date);
    status('PDF créé. Ouvre-le pour le vérifier et le signer.');
  } catch {
    if (revision === currentRevision) status('Impossible de créer le PDF. Réessaie.');
  } finally {
    $('print').disabled = false;
  }
};

function openPDF() {
  if (!documentPDF || dialog.open) return;
  renderPreview();
  dialog.showModal();
  status(documentPDF.signed ? 'PDF signé.' : 'PDF en attente de signature.');
}
$('openpdf').onclick = openPDF;
$('closepdf').onclick = () => dialog.close();
dialog.addEventListener('close', () => {
  clearSignature();
  $('pdfpages').replaceChildren();
});
$('clearsignature').onclick = clearSignature;

function penPosition(event) {
  const bounds = pad.getBoundingClientRect();
  return [(event.clientX - bounds.left) * pad.width / bounds.width,
    (event.clientY - bounds.top) * pad.height / bounds.height];
}
pad.addEventListener('pointerdown', event => {
  if (signaturePointer !== null || event.button !== 0) return;
  signaturePointer = event.pointerId;
  pad.setPointerCapture(event.pointerId);
  ink.strokeStyle = '#172535';
  ink.lineWidth = 3;
  ink.lineCap = 'round';
  ink.lineJoin = 'round';
  ink.beginPath();
  ink.moveTo(...penPosition(event));
});
pad.addEventListener('pointermove', event => {
  if (event.pointerId !== signaturePointer) return;
  ink.lineTo(...penPosition(event));
  ink.stroke();
  $('applysignature').disabled = false;
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  pad.addEventListener(event, e => {
    if (e.pointerId === signaturePointer) signaturePointer = null;
  });
}
$('applysignature').onclick = () => {
  if (!documentPDF || documentPDF.signed || $('applysignature').disabled) return;
  const {pages, canvas, date} = documentPDF;
  try {
    const signedCanvas = document.createElement('canvas');
    signedCanvas.width = width;
    signedCanvas.height = height;
    const ctx = signedCanvas.getContext('2d', {alpha: false});
    ctx.drawImage(canvas, 0, 0);
    ctx.drawImage(pad, right - 400, 1390, 400, 100);
    const signedPages = [...pages.slice(0, -1), signedCanvas.toDataURL('image/jpeg', 0.96)];
    displayPDF(signedPages, null, date, true);
    clearSignature();
    status('Signature apposée sur le PDF. Tu peux partager ou enregistrer cette version.');
  } catch {
    status('Impossible d’apposer la signature. Réessaie.');
  }
};

async function sharePDF() {
  if (!documentPDF) return;
  try {
    const {blob, filename} = documentPDF;
    const data = {files: [new File([blob], filename, {type: 'application/pdf'})]};
    if (typeof navigator.share === 'function' && (!navigator.canShare || navigator.canShare(data))) {
      // iOS requires the original tap to still be active here.
      await navigator.share(data);
      return;
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
  }
  openPDF();
  status('Partage direct indisponible. Enregistre le PDF puis partage-le depuis Fichiers.');
}
$('sharepdf').onclick = sharePDF;
$('sharepreview').onclick = sharePDF;

window.addEventListener('pagehide', () => {
  $('patient').value = '';
  $('content').value = '';
  invalidatePDF();
});

if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
