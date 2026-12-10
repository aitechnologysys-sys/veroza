/**
 * @jest-environment @happy-dom/jest-environment
 */
// Proves the component-test setup works: a DOM, Testing Library, events.
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((c) => c + 1)}>
      Clicked {count}
    </button>
  );
}

describe('component test environment', () => {
  it('renders into a DOM and handles a click', () => {
    render(<Counter />);
    fireEvent.click(screen.getByRole('button', { name: 'Clicked 0' }));
    expect(screen.getByRole('button', { name: 'Clicked 1' })).toBeTruthy();
  });
});
