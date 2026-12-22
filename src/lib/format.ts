/** Indian digit grouping (lakhs and crores), two decimals: 101633.51 -> "1,01,633.51". */
export const indianNumber = (n: number): string =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
