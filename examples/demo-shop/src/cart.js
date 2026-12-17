const items = [];

export function newCart() {
  return { add: sku => items.push(sku), count: () => items.length };
}

export function subtotal(lines) {
  return lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
}

export function memberPrice(cents) {
  return Math.round(cents * 0.95);
}
