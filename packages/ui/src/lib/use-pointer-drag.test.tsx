import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { usePointerDrag } from './use-pointer-drag';

function Dragged({ onMove }: { onMove: () => void }) {
  const onPointerDown = usePointerDrag({
    sourceSelector: '[data-source]',
    targetSelector: '[data-target]',
    threshold: 4,
    onMove,
    onEnd: () => {},
  });

  return (
    <div onPointerDown={onPointerDown}>
      <button data-source="">Handle</button>
      <div data-source="">
        <button>Inside a row</button>
      </div>
    </div>
  );
}

afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint');
  Reflect.deleteProperty(HTMLElement.prototype, 'setPointerCapture');
});

// Catches: a block's handle that cannot be dragged, or a row dragged by a press on its button.
it.each([
  ['Handle', 'a button that is the source', 1],
  ['Inside a row', 'no button inside a source', 0],
])('«%s»: %s starts a drag', (name, _rule, moves) => {
  document.elementFromPoint = () => null;
  HTMLElement.prototype.setPointerCapture = () => {};
  const onMove = vi.fn();
  render(<Dragged onMove={onMove} />);
  const mouse = { pointerId: 1, pointerType: 'mouse', button: 0 };

  fireEvent.pointerDown(screen.getByRole('button', { name }), {
    ...mouse,
    clientX: 0,
  });

  fireEvent.pointerMove(window, { ...mouse, clientX: 10 });

  expect(onMove).toHaveBeenCalledTimes(moves);
});
