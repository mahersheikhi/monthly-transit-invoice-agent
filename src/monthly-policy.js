export function workMonths(state, { year, month, day }) {
  const current = `${year}-${month}`;
  const work = Object.keys(state).filter(key => state[key].phase !== 'sent');
  if (Number(day) >= 3 && !state[current]) work.push(current);
  return [...new Set(work)].sort();
}
