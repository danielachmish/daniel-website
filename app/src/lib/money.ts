export const shekel = (agorot: number) => {
  const v = agorot / 100;
  return '₪' + (Number.isInteger(v) ? v.toLocaleString('he-IL') : v.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
};
export const toAgorot = (shekels: number | string) => Math.round(Number(shekels) * 100);
