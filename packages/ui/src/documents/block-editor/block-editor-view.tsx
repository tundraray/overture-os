'use client';

import { useContext, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'use-intl';
import { useStore } from 'zustand';
import { AnswerLinkContext } from '../../answer-link';
import { BlockField } from './block-field';
import type { BlockEditor, Drawn } from './block-editor';
import { TextMenusView } from './text-menus-view';
import { BLOCK_KIND_NAMES, readVerbatim } from './block-kinds';
import {
  CODE_BLOCK_CLASS,
  CODE_BLOCK_WRAPPER_CLASS,
} from '../../markdown-classes';
import { DocumentMarkdown } from '../document-platform';
import { CodeBlockHeader } from '../document-platform';
import { reportFenceTitle } from '../report-fence-title';

/** Text the eye does not see: a formula next to it is drawn in its line and not as a formula of its own. */
const IN_LINE = '&#8203;';

/**
 * Puts a live editor on the page and takes it off again, whole. The charts, diagrams, formulas and image links in its
 * text are ordinary Markdown, drawn into the places the editor keeps for them.
 */
export function BlockEditorView({ editor }: { editor: BlockEditor }) {
  const host = useRef<HTMLDivElement>(null);
  const drawn = useStore(editor.state, (state) => state.drawn);
  useLayoutEffect(() => {
    host.current?.append(editor.element);
    return () => editor.element.remove();
  }, [editor]);
  const openLink = useContext(AnswerLinkContext);
  useLayoutEffect(() => {
    editor.menus.setLinkOpener(openLink);
    return () => editor.menus.setLinkOpener(null);
  }, [editor, openLink]);
  const text = (
    <>
      <div ref={host} />
      {/* Inside the field in React's tree too: it hears the pointer over a chart as over any other block. */}
      {drawn.map(({ id, dom, shows }) =>
        createPortal(<DrawnPlace shows={shows} />, dom, String(id)),
      )}
    </>
  );
  return (
    <>
      {editor.view.editable ? (
        <BlockField editor={editor}>{text}</BlockField>
      ) : (
        text
      )}
      <TextMenusView editor={editor} />
    </>
  );
}

function DrawnPlace({ shows }: { shows: Drawn }) {
  if (shows.kind === 'codeHeader')
    return (
      <CodeBlockHeader language={shows.language} readCode={shows.readCode} />
    );
  if (shows.kind === 'asIs') return <AsIsBlock text={shows.text} />;
  return shows.inline ? (
    <DocumentMarkdown text={`${IN_LINE}${shows.text}`} />
  ) : (
    <VisualBlock text={shows.text} />
  );
}

/** Markup the editor cannot format: its source under a caption that says so. */
function AsIsBlock({ text }: { text: string }) {
  const t = useTranslations('agents.documents.editor.blocks');
  return (
    <div
      role="group"
      aria-label={t('asIs')}
      className={CODE_BLOCK_WRAPPER_CLASS}
    >
      <CodeBlockHeader language={t('asIs')} readCode={() => text} />
      <pre className={CODE_BLOCK_CLASS}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

const TITLED_NAMES = {
  visualization: 'chat.inlineVis.named',
  report: 'agents.documents.editor.blocks.reportNamed',
  diagram: 'chat.diagram.named',
} as const;

/** A chart, a report, a diagram or a formula, named by its title and kind. */
function VisualBlock({ text }: { text: string }) {
  const t = useTranslations();
  const { kind, info, code } = readVerbatim(text);
  const title = kind === 'report' ? reportFenceTitle(code) : info;
  const named =
    !title || kind === 'formula' || kind === 'asIs'
      ? t(BLOCK_KIND_NAMES[kind])
      : t(TITLED_NAMES[kind], { title });
  return (
    <div role="group" aria-label={named}>
      <DocumentMarkdown text={text} />
    </div>
  );
}
