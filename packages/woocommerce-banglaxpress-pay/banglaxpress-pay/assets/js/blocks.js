(function () {
  if (!window.wc || !window.wc.wcBlocksRegistry || !window.wc.wcSettings) {
    return;
  }
  const settings = window.wc.wcSettings.getSetting('banglaxpress_pay_data', {});
  const el = window.wp.element.createElement;
  const decode = window.wp.htmlEntities.decodeEntities;
  const title = decode(settings.title || 'BanglaXpress PAY');
  const description = decode(settings.description || 'Pay via bKash, Nagad, Rocket, BanglaQR, or Bank Transfer.');

  window.wc.wcBlocksRegistry.registerPaymentMethod({
    name: 'banglaxpress_pay',
    label: el('span', null, title),
    content: el('p', null, description),
    edit: el('p', null, description),
    canMakePayment: function () { return true; },
    ariaLabel: title,
    supports: { features: ['products'] },
  });
})();
