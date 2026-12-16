export const sourceFamily = ({ source }: { source: string }): string =>
  source === 'email' ? 'gmail' : source === 'text-messages' ? 'messages' : source;
