export function shippingFee(subtotal: number) {
  return subtotal > 50 ? 0 : 5;
}
