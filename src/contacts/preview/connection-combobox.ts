interface ConnectionChoice {
  id: string;
  label: string;
  detail: string;
  methods?: string[];
}

// Serialized into the offline page. Keep search and highlighting on the same folded text.
export function connectionCombobox(input: HTMLInputElement, choose: (id: string) => void,
  available?: (id: string) => boolean, onEdit?: () => void) {
  const list = document.getElementById(input.getAttribute('aria-controls') ?? '');
  if (!list) throw new Error(`Missing listbox for ${input.id}`);
  const status = list.nextElementSibling as HTMLElement;
  type Field = { text: string; key: string };
  // Method shorthand avoids transpiler naming helpers inside the serialized function.
  const { fold, digits, field, matches, close, label, open, select } = {
    fold(value: string) { return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US'); },
    digits(value: string) { return value.replace(/\D/g, ''); },
    field(text: string): Field { return { text, key: fold(text) }; },
    matches(value: Field, term: string) {
      return value.key.includes(term) ||
        (/^\+?\d+$/.test(term) && /^[+\d][\d(). -]+$/.test(value.text) && digits(value.text).includes(digits(term)));
    },
    close() {
      list.hidden = status.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    },
    label(value: Field, terms: string[], target: HTMLElement) {
      const ranges: [number, number][] = [];
      for (const term of terms) {
        const direct = value.key.indexOf(term);
        if (direct >= 0) ranges.push([direct, direct + term.length]);
        else if (matches(value, term)) {
          const positions = [...value.text.matchAll(/\d/g)].map(match => match.index);
          const start = digits(value.text).indexOf(digits(term));
          const span = [positions[start], positions[start + digits(term).length - 1] + 1] as const;
          ranges.push([fold(value.text.slice(0, span[0])).length, fold(value.text.slice(0, span[1])).length]);
        }
      }
      if (!ranges.length) {
        target.append(value.text);
        return;
      }
      let marked = false, offset = 0, run = '';
      const { flush } = {
        flush() {
          if (!run) return;
          if (marked) {
            const mark = document.createElement('mark');
            mark.textContent = run;
            target.append(mark);
          } else target.append(run);
          run = '';
        }
      };
      for (const char of value.text) {
        const width = fold(char).length;
        const next: boolean = width ? ranges.some(([start, end]) => offset < end && offset + width > start) : marked;
        if (marked !== next) flush();
        marked = next;
        run += char;
        offset += width;
      }
      flush();
    },
    open() {
      const query = fold(input.value.trim());
      const terms = /^[+\d(][\d(). +\-]+$/.test(query) && digits(query).length >= 3
        ? [digits(query)] : query.split(/\s+/).filter(Boolean);
      const first = terms.join(' '), best: typeof options = [], partial: typeof options = [];
      for (const option of options) {
        if (available?.(option.id) === false || !terms.every(term => matches(option.label, term) ||
          matches(option.detail, term) || option.methods.some(value => matches(value, term)))) continue;
        const bucket = option.label.key.startsWith(first) ? best : partial;
        if (bucket.length < 16) bucket.push(option);
        if (best.length === 16) break;
      }
      results = [...best, ...partial].slice(0, 16);
      list.replaceChildren(...results.map((option, index) => {
        const row = document.createElement('li');
        row.className = 'ui-row';
        row.role = 'option';
        row.id = `${list.id}-${index}`;
        row.dataset.choice = option.id;
        row.setAttribute('aria-selected', 'false');
        const title = document.createElement('span');
        label(option.label, terms, title);
        const meta = document.createElement('small');
        label(option.detail, terms, meta);
        for (const method of option.methods.filter(value => terms.some(term => matches(value, term)))) {
          if (meta.textContent) meta.append(' · ');
          label(method, terms, meta);
        }
        row.append(title, meta);
        return row;
      }));
      status.textContent = results.length ? '' : 'No matches';
      status.hidden = !!results.length;
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    },
    select(index: number) {
      const option = results[index];
      if (!option || available?.(option.id) === false) return;
      input.value = option.label.text;
      close();
      choose(option.id);
    }
  };
  let options: { id: string; label: Field; detail: Field; methods: Field[] }[] = [];
  let results: typeof options = [], active = -1;

  input.addEventListener('input', () => { onEdit?.(); open(); });
  input.addEventListener('click', () => { if (list.hidden) open(); });
  input.addEventListener('blur', close);
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const option = (event.target as Element).closest('[role="option"]');
    if (option) select([...list.children].indexOf(option));
  });
  input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) open();
      if (!results.length) return;
      list.children[active]?.setAttribute('aria-selected', 'false');
      active = active < 0 ? (event.key === 'ArrowDown' ? 0 : results.length - 1) :
        (active + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
      const row = list.children[active];
      row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', row.id);
      row.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && !list.hidden) {
      event.preventDefault();
      select(Math.max(0, active));
    }
  });
  return {
    setChoices(choices: ConnectionChoice[]) {
      options = choices.map(({ id, label, detail, methods = [] }) =>
        ({ id, label: field(label), detail: field(detail), methods: methods.map(field) }));
      if (!list.hidden) open();
    },
    reset() { input.value = ''; close(); }
  };
}

export function connectionPicker(id: string, label: string) {
  return `<div class="connection-picker"><label for="${id}">${label}</label>
<input class="ui-input" id="${id}" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false"
 aria-controls="${id}-options" autocomplete="off" spellcheck="false">
<ul id="${id}-options" role="listbox" aria-label="${label}" hidden></ul><p class="muted" role="status" hidden></p></div>`;
}

export const CONNECTION_PICKER_STYLE = `.connection-picker{position:relative;min-width:0;font-size:var(--text-small)}
.connection-picker label{display:block;margin-bottom:3px}
.connection-picker input{width:100%;min-width:0;min-height:44px}
.connection-picker ul,.connection-picker p{position:absolute;z-index:3;inset-inline:0;top:100%;padding:4px;margin:2px 0 0;
max-height:15rem;overflow:auto;list-style:none;border:1px solid var(--line);border-radius:var(--radius-input);background:var(--surface)}
.connection-picker li{padding:5px 8px;border-radius:4px;cursor:pointer;overflow-wrap:anywhere}
.connection-picker li:hover,.connection-picker li[aria-selected=true]{background:var(--sunken)}
.connection-picker li small{display:block;color:var(--muted)}
.connection-picker mark{color:inherit;background:var(--warm-soft)}`;
