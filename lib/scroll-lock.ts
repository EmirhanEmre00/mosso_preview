/* Hiding the page scrollbar widens the page. Padding the body by the same amount keeps the
   content behind a dialog from jumping sideways. */
export function lockPageScroll() {
  const root = document.documentElement;
  const before = root.clientWidth;
  document.body.style.overflow = 'hidden';
  const gained = root.clientWidth - before;
  if (gained > 0) document.body.style.paddingRight = `${gained}px`;
}

export function unlockPageScroll() {
  document.body.style.overflow = '';
  document.body.style.paddingRight = '';
}
