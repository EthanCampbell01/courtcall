// "1 event", "3 events", "1 match", "2 matches"
export const plural = (n, one, many = `${one}s`) => `${n} ${Number(n) === 1 ? one : many}`;
