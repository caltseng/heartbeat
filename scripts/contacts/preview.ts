const escape = (value: unknown) => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

export { escape, PNG_SIGNATURE };
