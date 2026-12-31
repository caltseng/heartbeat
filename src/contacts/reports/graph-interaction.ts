// Fixed browser program: report text is never interpolated into executable code.
export const GRAPH_SCRIPT = String.raw`(() => {
  const workspace = document.querySelector('.workspace');
  const inspector = document.querySelector('#inspector');
  const status = document.querySelector('#selection-status');
  const picker = document.querySelector('#person-picker');
  const sheets = [...document.querySelectorAll('.map-sheet')];
  const sheetPicker = document.querySelector('#sheet-picker');
  let selected = null;
  let tableLink = null;
  function select(id, origin = null) {
    const source = document.getElementById(id);
    if (!source || !source.matches('.selection')) return;
    selected = id;
    tableLink = origin;
    const copy = source.cloneNode(true);
    copy.removeAttribute('id');
    copy.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
    inspector.replaceChildren(copy);
    document.querySelectorAll('[data-person]').forEach(link => {
      if (link.dataset.person === id) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
    marks.forEach((mark, person) => mark.classList.toggle('current', person === id));
    picker.value = id;
    if (!tableLink) {
      const sheet = sheets.find(node => node.querySelector('[data-person="' + id + '"]'));
      if (sheet) {
        const index = sheets.indexOf(sheet);
        showSheet(index);
        cameras[index].reveal(sheet.querySelector('[data-person="' + id + '"]'));
      }
    }
    status.textContent = source.querySelector('h3').textContent;
    inspector.focus({ preventScroll: true });
    if (tableLink) {
      const heading = copy.querySelector('h3').getBoundingClientRect();
      const panel = inspector.parentElement.getBoundingClientRect();
      if (heading.top < Math.max(0, panel.top) || heading.bottom > Math.min(innerHeight, panel.bottom)) {
        copy.scrollIntoView({ block: 'start', inline: 'nearest' });
      }
    }
  }
  const marks = new Map([...document.querySelectorAll('.map [data-person]')]
    .map(mark => [mark.dataset.person, mark]));
  document.addEventListener('focusin', event => {
    const link = event.target.closest && event.target.closest('a[data-person]');
    if (link && marks.has(link.dataset.person)) marks.get(link.dataset.person).classList.add('focused');
  });
  document.addEventListener('focusout', event => {
    const link = event.target.closest && event.target.closest('a[data-person]');
    if (link && marks.has(link.dataset.person)) marks.get(link.dataset.person).classList.remove('focused');
  });
  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-person]');
    const person = link?.dataset.person;
    if (!person || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    select(person, link.closest('#people') ? link : null);
  });
  picker.addEventListener('change', () => select(picker.value));
  const cameras = sheets.map(sheet => {
    const svg = sheet.querySelector('svg');
    const output = sheet.querySelector('output');
    const base = svg.getAttribute('viewBox').split(' ').map(Number);
    let box = base.slice(), pointer = null, dragged = false;
    function paint() {
      svg.setAttribute('viewBox', box.join(' '));
      output.textContent = Math.round(100 * base[2] / box[2]) + '%';
    }
    function zoom(factor) {
      const size = Math.max(base[2] / 4, Math.min(base[2] * 1.5, box[2] * factor));
      const height = size * base[3] / base[2];
      box = [box[0] + (box[2] - size) / 2, box[1] + (box[3] - height) / 2, size, height];
      paint();
    }
    function pan(x, y) {
      box[0] = Math.max(base[0] - base[2] / 2, Math.min(base[0] + base[2], box[0] + x * box[2]));
      box[1] = Math.max(base[1] - base[3] / 2, Math.min(base[1] + base[3], box[1] + y * box[3]));
      paint();
    }
    sheet.querySelectorAll('[data-camera]').forEach(button => button.addEventListener('click', () => {
      const action = button.dataset.camera;
      if (action === 'in') zoom(0.8);
      if (action === 'out') zoom(1.25);
      if (action === 'fit') { box = base.slice(); paint(); }
      if (action === 'left') pan(-0.15, 0);
      if (action === 'right') pan(0.15, 0);
      if (action === 'up') pan(0, -0.15);
      if (action === 'down') pan(0, 0.15);
    }));
    svg.addEventListener('keydown', event => {
      if (event.target !== svg) return;
      const actions = { ArrowLeft: [-0.15, 0], ArrowRight: [0.15, 0],
        ArrowUp: [0, -0.15], ArrowDown: [0, 0.15] };
      if (actions[event.key]) { event.preventDefault(); pan(...actions[event.key]); }
      if (event.key === '+' || event.key === '=') { event.preventDefault(); zoom(0.8); }
      if (event.key === '-') { event.preventDefault(); zoom(1.25); }
      if (event.key === 'Home') { event.preventDefault(); box = base.slice(); paint(); }
    });
    svg.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || event.target.closest('a')) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      dragged = false;
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!pointer || pointer.id !== event.pointerId) return;
      const rect = svg.getBoundingClientRect();
      const size = Math.min(rect.width, rect.height);
      const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
      if (!dragged && Math.hypot(dx, dy) < 5) return;
      dragged = true;
      pan(-dx / size, -dy / size);
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    });
    function release(event) {
      if (pointer && pointer.id === event.pointerId) pointer = null;
    }
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    svg.addEventListener('lostpointercapture', release);
    paint();
    return { reveal: link => {
      const x = Number(link.dataset.x), y = Number(link.dataset.y);
      if (x < box[0] + 45 || x > box[0] + box[2] - 45 ||
          y < box[1] + 45 || y > box[1] + box[3] - 45) {
        box[0] = x - box[2] / 2;
        box[1] = y - box[3] / 2;
        paint();
      }
    } };
  });
  function showSheet(index) {
    sheets.forEach((sheet, i) => { sheet.hidden = i !== index; });
    sheetPicker.value = String(index);
  }
  sheetPicker.addEventListener('change', () => showSheet(Number(sheetPicker.value)));
  document.querySelector('#previous-sheet').addEventListener('click', () =>
    showSheet((Number(sheetPicker.value) + sheets.length - 1) % sheets.length));
  document.querySelector('#next-sheet').addEventListener('click', () =>
    showSheet((Number(sheetPicker.value) + 1) % sheets.length));
  document.querySelector('#clear-selection').addEventListener('click', () => {
    selected = null;
    tableLink = null;
    inspector.replaceChildren();
    status.textContent = 'Select a person to inspect their saved evidence.';
    picker.value = '';
    document.querySelectorAll('[aria-current]').forEach(node => node.removeAttribute('aria-current'));
    marks.forEach(mark => mark.classList.remove('current'));
    picker.focus({ preventScroll: true });
  });
  document.querySelector('#return-person').addEventListener('click', () => {
    if (tableLink) {
      tableLink.focus({ preventScroll: true });
      const rect = tableLink.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > innerHeight || rect.left < 0 || rect.right > innerWidth) {
        tableLink.scrollIntoView({ block: 'center', inline: 'nearest' });
      }
      return;
    }
    const sheet = sheets.find(node => !node.hidden);
    const link = selected && sheet.querySelector('[data-person="' + selected + '"]');
    (link || picker).focus({ preventScroll: true });
  });
  workspace.classList.add('interactive');
  document.documentElement.classList.add('graph-ready');
  showSheet(0);
})();`;
