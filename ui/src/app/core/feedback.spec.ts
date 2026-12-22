import { toast } from '@spartan-ng/brain/sonner';

import { Feedback, UNDO_WINDOW_MS } from './feedback';

describe('Feedback', () => {
  it('emits a success toast with sonner’s default lifetime', () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue(0);

    new Feedback().success('Saved.');

    expect(success).toHaveBeenCalledWith('Saved.');
    success.mockRestore();
  });

  it('emits a 10s success toast stating the consequence, whose Undo runs the undo', () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue(0);
    const undo = vi.fn();

    new Feedback().undoable(
      { message: 'Issue muted.', consequence: 'New events are still stored.' },
      undo,
    );

    expect(success).toHaveBeenCalledWith('Issue muted.', {
      description: 'New events are still stored.',
      duration: 10_000,
      action: { label: 'Undo', onClick: expect.any(Function) },
    });
    expect(undo).not.toHaveBeenCalled();
    success.mock.calls[0][1]!.action!.onClick(new MouseEvent('click'));
    expect(undo).toHaveBeenCalledOnce();
    success.mockRestore();
  });

  it('returns the Undo toast’s id so it can be dismissed', () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue('t1');
    const dismiss = vi.spyOn(toast, 'dismiss').mockReturnValue('t1');
    const feedback = new Feedback();

    const id = feedback.undoable({ message: 'm', consequence: 'c' }, vi.fn());
    feedback.dismiss(id);

    expect(dismiss).toHaveBeenCalledWith('t1');
    success.mockRestore();
    dismiss.mockRestore();
  });

  it('emits an error toast that persists for 10s', () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(0);

    new Feedback().error('Failed.');

    expect(error).toHaveBeenCalledWith('Failed.', { duration: 10_000 });
    error.mockRestore();
  });

  it('emits an error toast that offers Undo for as long as Undo works, and returns its id', () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue('t2');
    const undo = vi.fn();

    const id = new Feedback().error('Failed.', undo);

    expect(id).toBe('t2');
    expect(error).toHaveBeenCalledWith('Failed.', {
      duration: UNDO_WINDOW_MS,
      action: { label: 'Undo', onClick: expect.any(Function) },
    });
    expect(undo).not.toHaveBeenCalled();
    error.mock.calls[0][1]!.action!.onClick(new MouseEvent('click'));
    expect(undo).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
