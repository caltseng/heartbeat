export function groupBy<T, K>(rows: Iterable<T>, key: (row: T) => K): Map<K, T[]> {
  const index = new Map<K, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = index.get(id);
    if (group) group.push(row);
    else index.set(id, [row]);
  }
  return index;
}

export function groupByKeys<T, K>(rows: Iterable<T>, keys: (row: T) => Iterable<K>): Map<K, T[]> {
  const index = new Map<K, T[]>();
  for (const row of rows) {
    for (const id of new Set(keys(row))) {
      const group = index.get(id);
      if (group) group.push(row);
      else index.set(id, [row]);
    }
  }
  return index;
}
