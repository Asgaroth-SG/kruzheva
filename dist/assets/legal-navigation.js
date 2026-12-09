const doc = document.querySelector('.legal-document');
const toc = document.querySelector('.legal-toc');
if (doc && toc) {
  [...doc.querySelectorAll('h2')].forEach((heading,index) => { heading.id = 'section-' + (index + 1); });
  doc.querySelector('.legal-revision').after(toc);
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
