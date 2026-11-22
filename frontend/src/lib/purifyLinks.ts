// Alert text from STB is shown as HTML (DOMPurify). A link in it must not
// carry one of OpenTB's own fragment commands (#opentb-id=, #opentb-state=,
// #opentb-admin-link=): tapped, it would change this device's id, its saved
// state or its admin key. Such a link loses its address.
import DOMPurify from 'dompurify';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const href = node.getAttribute?.('href');
  if (href && /#.*opentb-/i.test(href)) node.removeAttribute('href');
});
