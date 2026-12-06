/**
 * The names of the tour's steps, each the value of the `data-tour` anchor on the shell element the step stands at
 * (chat-shell design-news-and-tour.md, KD-5); here so an area marks its element without importing the shell.
 */
export type TourStepName =
  'new-chat' | 'composer-add' | 'panel' | 'agents' | 'notifications';
