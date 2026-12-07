import { invitationImage } from './invitation-design.js?v=entry-copy';

const pageWidth = 595.28;
const pageHeight = 841.89;
const margin = 28;
const gap = 12;
const ticketsPerPage = 4;

async function imageStream(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const rgb = new Uint8Array(width * height * 3);
  for (let source = 0, target = 0; source < data.length; source += 4) {
    const alpha = data[source + 3] / 255;
    for (let channel = 0; channel < 3; channel += 1) {
      rgb[target++] = Math.round(data[source + channel] * alpha + 255 * (1 - alpha));
    }
  }
  if (typeof CompressionStream === 'function') {
    const compressed = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
    return { data: new Uint8Array(await new Response(compressed).arrayBuffer()), filter: ' /Filter /FlateDecode' };
  }
  return { data: rgb, filter: '' };
}

export async function buildInvitationPdf(tickets, event) {
  if (!tickets.length) throw new Error('Empty invitation list');
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const pages = Array.from({ length: Math.ceil(tickets.length / ticketsPerPage) }, (_, index) => {
    const start = index * ticketsPerPage;
    return { id: 3 + index * (ticketsPerPage + 2), tickets: tickets.slice(start, start + ticketsPerPage) };
  });

  function write(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }

  function begin(id) {
    offsets[id] = length;
    write(`${id} 0 obj\n`);
  }

  function object(id, value) {
    begin(id);
    write(value + '\nendobj\n');
  }

  function stream(id, attributes, bytes) {
    begin(id);
    write(`<< ${attributes} /Length ${bytes.length} >>\nstream\n`);
    write(bytes);
    write('\nendstream\nendobj\n');
  }

  write('%PDF-1.4\n');
  write(new Uint8Array([37, 226, 227, 207, 211, 10]));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map(page => page.id + ' 0 R').join(' ')}] >>`);

  for (const page of pages) {
    const contentId = page.id + 1;
    const images = [];
    for (const [index, ticket] of page.tickets.entries()) {
      const canvas = await invitationImage(ticket, event);
      const { width, height } = canvas;
      const imageData = await imageStream(canvas);
      canvas.width = canvas.height = 0;
      const id = page.id + 2 + index;
      const name = 'Ticket' + (index + 1);
      stream(id, `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Interpolate false${imageData.filter}`, imageData.data);
      images.push({ id, name, width, height });
    }

    const maxWidth = Math.max(...images.map(({ width }) => width));
    const totalHeight = images.reduce((sum, { height }) => sum + height, 0);
    const scale = Math.min((pageWidth - margin * 2) / maxWidth,
      (pageHeight - margin * 2 - gap * (images.length - 1)) / totalHeight);
    let top = pageHeight - margin;
    const commands = images.map(({ name, width, height }) => {
      const w = width * scale;
      const h = height * scale;
      const matrix = [w, 0, 0, h, (pageWidth - w) / 2, top - h].map(n => n.toFixed(5)).join(' ');
      top -= h + gap;
      return `q\n${matrix} cm\n/${name} Do\nQ\n`;
    });
    const resources = images.map(({ id, name }) => `/${name} ${id} 0 R`).join(' ');
    object(page.id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << ${resources} >> >> /Contents ${contentId} 0 R >>`);
    stream(contentId, '', encoder.encode(commands.join('')));
  }

  const crossReference = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) write(String(offset).padStart(10, '0') + ' 00000 n \n');
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
