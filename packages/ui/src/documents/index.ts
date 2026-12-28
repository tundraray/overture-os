export * from './comment-place';
export * from './line-diff';
export * from './version-history';
export * from './leave-guard';
export * from './edit-drafts';
export * from './use-edge-scroll';
export * from './use-saved-shown';
export * from './arriving-area';
export * from './document-access';
export * from './document-view';
export { chooseBlock, moveBlock } from './block-editor/block-edits';
export { BlockEditorView } from './block-editor/block-editor-view';
export { textPlace } from './block-editor/text-place';
export {
  COMMENT_MARK_ATTRIBUTE,
  CommentActionContext,
} from './block-editor/comment-action';
export { type CommentPhrase } from './block-editor/comment-marks';
export { BlockFieldRoom } from './block-editor/block-field-room';
export * from './document-platform';
export { FormChoice, Counter, textOverflow, ShimmerLabel } from './form-parts';
export { DocumentLeaveDialog } from './leave-dialog';
export * from './report-fence-title';
export * from './conversation-documents';
export { CancelledDocumentEdits } from './cancelled-edits';
export type { BlockEditor } from './block-editor/block-editor';
export async function createBlockEditor(
  ...args: Parameters<
    typeof import('./block-editor/block-editor').createBlockEditor
  >
) {
  const editor = await import('./block-editor/block-editor');
  return editor.createBlockEditor(...args);
}
