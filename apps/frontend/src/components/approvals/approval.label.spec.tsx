/**
 * @jest-environment @happy-dom/jest-environment
 */
import { fireEvent, render, screen } from '@testing-library/react';

jest.mock('@gitroom/react/translation/get.transation.service.client', () => ({
  useT: () => (_key: string, fallback: string) => fallback,
}));

import { ApprovalLabel } from '@gitroom/frontend/components/approvals/approval.label';
import { expandPosts, minifyPosts } from '@gitroom/helpers/utils/posts.list.minify';

const FUTURE = '2100-01-08T17:00:00.000Z';
const PAST = '2020-01-08T17:00:00.000Z';

const post = (status?: string, state = 'DRAFT', publishDate = FUTURE): any => ({
  id: 'post1',
  state,
  publishDate,
  approval: status ? { status } : null,
});

describe('ApprovalLabel', () => {
  it.each([
    ['WAITING', 'DRAFT', FUTURE, 'Waiting'],
    ['WAITING', 'DRAFT', PAST, 'No answer'],
    ['CHANGES', 'DRAFT', FUTURE, 'Changes'],
    ['APPROVED', 'QUEUE', FUTURE, 'Approved'],
    ['MISSED', 'DRAFT', PAST, 'Missed'],
    // Refused at its time, because the client had not approved it
    ['WAITING', 'ERROR', PAST, 'No answer'],
    ['CHANGES', 'ERROR', PAST, 'Changes'],
  ])('%s in state %s at %s reads "%s"', (status, state, date, text) => {
    render(<ApprovalLabel post={post(status, state, date)} />);

    expect(screen.getByRole('button').textContent).toBe(text);
  });

  it.each([
    [undefined, 'DRAFT'],
    ['OFF', 'QUEUE'],
    ['NOT_ASKED', 'DRAFT'],
    ['APPROVED', 'PUBLISHED'],
    ['APPROVED', 'ERROR'],
    [undefined, 'ERROR'],
  ])('approval %s in state %s shows nothing', (status, state) => {
    const { container } = render(<ApprovalLabel post={post(status, state)} />);

    expect(container.innerHTML).toBe('');
  });

  it('opens the record without opening the editor behind it', () => {
    const openRecord = jest.fn();
    const openEditor = jest.fn();
    render(
      <div onClick={openEditor}>
        <ApprovalLabel post={post('WAITING')} onClick={openRecord} />
      </div>
    );

    fireEvent.click(screen.getByRole('button'));

    expect(openRecord).toHaveBeenCalledTimes(1);
    expect(openEditor).not.toHaveBeenCalled();
  });

  it('the status survives the short keys of the calendar response', () => {
    const [expanded] = expandPosts(minifyPosts({ posts: [post('WAITING')] })).posts;

    expect(expanded.approval).toEqual({ status: 'WAITING' });
  });
});
