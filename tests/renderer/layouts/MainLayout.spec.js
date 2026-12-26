import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import MainLayout from '@renderer/layouts/MainLayout';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));
jest.mock('@renderer/components/Sidebar', () => {
  const { Link } = jest.requireActual('react-router-dom');
  const Sidebar = () => <Link to="/students">الطلاب</Link>;
  return Sidebar;
});
jest.mock('@renderer/components/OnboardingGuide', () => () => null);
jest.mock('@renderer/components/settings/TransferKeyRequiredPrompt', () => () => null);

let broken;
const Classes = () => {
  if (broken) throw new Error('unreadable schedule');
  return <p>صفحة الفصول</p>;
};

beforeEach(() => {
  broken = true;
  jest.spyOn(console, 'error').mockImplementation(() => {});
  render(
    <MemoryRouter initialEntries={['/classes']}>
      <Routes>
        <Route path="/" element={<MainLayout />}>
          <Route path="classes" element={<Classes />} />
          <Route path="students" element={<p>صفحة الطلاب</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
});

const message = () => screen.queryByText('تعذر عرض هذه الصفحة');

it('keeps the menu when a page fails, and opens the other pages', async () => {
  expect(message()).toBeInTheDocument();
  expect(console.error).toHaveBeenCalledWith(
    'A page failed to draw:',
    expect.objectContaining({ message: 'unreadable schedule' }),
    expect.anything(),
  );

  await userEvent.click(screen.getByText('الطلاب'));

  expect(screen.getByText('صفحة الطلاب')).toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();
});

it('draws the page again on «إعادة المحاولة»', async () => {
  broken = false;
  await userEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

  expect(screen.getByText('صفحة الفصول')).toBeInTheDocument();
  expect(message()).not.toBeInTheDocument();
});
