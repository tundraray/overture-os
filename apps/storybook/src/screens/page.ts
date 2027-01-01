/** The parameters of a file of screens: the whole page, in the docs in a frame of its own; `component` says what it is for. */
export const pageParameters = (component: string) => ({
  layout: 'fullscreen' as const,
  docs: {
    story: { inline: false, height: '800px' },
    description: { component },
  },
});

/** The width of a phone. */
export const NARROW = { viewport: { value: 'mobile2' } };
