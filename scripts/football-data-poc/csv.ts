export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let state: 'start' | 'unquoted' | 'quoted' | 'closed' = 'start';

  function endField() {
    row.push(field);
    field = '';
    state = 'start';
  }

  function endRow() {
    endField();
    if (row.some((value) => value.trim() !== '')) rows.push(row);
    row = [];
  }

  const text = input.replace(/^\uFEFF/, '');
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (state === 'quoted') {
      if (character === '"' && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        state = 'closed';
      } else {
        field += character;
      }
    } else if (character === ',') {
      endField();
    } else if (character === '\r' || character === '\n') {
      if (character === '\r' && text[index + 1] === '\n') index += 1;
      endRow();
    } else if (character === '"' && state === 'start') {
      state = 'quoted';
    } else {
      if (state === 'closed' || character === '"') throw new Error('Malformed CSV field.');
      field += character;
      state = 'unquoted';
    }
  }

  if (state === 'quoted') throw new Error('Unclosed CSV field.');
  endRow();
  return rows;
}
