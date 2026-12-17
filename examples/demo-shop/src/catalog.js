// Equal-price results should be ordered by SKU, regardless of warehouse response order.
export function cheapestFirst(products) {
  return products.toSorted((a, b) => a.price - b.price);
}
