export const sourceFamily = ({ source }: { source: string }): string =>
  source === 'email' ? 'gmail' : source === 'text-messages' || /^muse-text-messages(?:-\d+)?$/.test(source) ? 'messages' : source;
