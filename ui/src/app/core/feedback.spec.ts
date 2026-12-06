import { toast } from '@spartan-ng/brain/sonner';

import { Feedback } from './feedback';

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
      { message: 'Issue ignored.', consequence: 'New events are dropped.' },
      undo,
    );

    expect(success).toHaveBeenCalledWith('Issue ignored.', {
      description: 'New events are dropped.',
      duration: 10_000,
      action: { label: 'Undo', onClick: expect.any(Function) },
    });
    expect(undo).not.toHaveBeenCalled();
    success.mock.calls[0][1]!.action!.onClick(new MouseEvent('click'));
    expect(undo).toHaveBeenCalledOnce();
    success.mockRestore();
  });

  it('emits an error toast that persists for 10s', () => {
    const error = vi.spyOn(toast, 'error').mockReturnValue(0);

    new Feedback().error('Failed.');

    expect(error).toHaveBeenCalledWith('Failed.', { duration: 10_000 });
    error.mockRestore();
  });
});
