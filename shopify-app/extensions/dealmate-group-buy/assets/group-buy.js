// DealMate group-buy block: keep the link on the variant the shopper has currently selected.
// Themes update the product form's hidden `id` input when a variant is picked, so the value is read at
// click time instead of relying on any theme-specific event.
(() => {
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest('a[data-dealmate-start]') : null;
    if (!link) return;
    const scope = link.closest('section, .shopify-section') || document;
    const input =
      scope.querySelector('form[action*="/cart/add"] [name="id"]') ||
      document.querySelector('form[action*="/cart/add"] [name="id"]');
    const variantId = input && /^\d{1,20}$/.test(String(input.value)) ? input.value : null;
    if (!variantId) return;
    const product = `${link.dataset.dealmateProduct}?variant=${variantId}`;
    link.href = `${link.dataset.dealmateStart}?url=${encodeURIComponent(product)}`;
  });
})();
