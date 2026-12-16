const cart: number[] = [];

export function addProduct(price: number) {
  cart.push(price);
  return cart.length;
}

export function checkoutTotal() {
  return cart.reduce((total, price) => total + price, 0);
}
