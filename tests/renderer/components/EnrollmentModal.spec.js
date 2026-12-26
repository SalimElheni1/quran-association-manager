import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import EnrollmentModal from '@renderer/components/EnrollmentModal';

jest.mock('react-bootstrap', () => jest.requireActual('react-bootstrap'));

const api = window.electronAPI;

it('students ticked for a class, then cancelled, are not ticked for the next one', async () => {
  const student = { id: 1, name: 'أحمد', date_of_birth: '2000-01-01', gender: 'Male' };
  api.getEnrollmentData = jest
    .fn()
    .mockResolvedValue({ enrolledStudents: [], notEnrolledStudents: [student] });
  api.getEligibleGroupsForClass = jest.fn().mockResolvedValue({ success: true, data: [] });
  const dialogFor = (show, id) => (
    <EnrollmentModal show={show} handleClose={jest.fn()} classData={{ id, name: `فصل ${id}` }} />
  );

  const { rerender } = render(dialogFor(true, 10));
  await screen.findByText('أحمد');
  fireEvent.click(screen.getAllByRole('checkbox')[0]);
  expect(screen.getByRole('button', { name: /^تسجيل \(/ })).toHaveTextContent('1');
  rerender(dialogFor(false, 10));
  rerender(dialogFor(true, 11));
  await screen.findByText('أحمد');

  expect(screen.getAllByRole('checkbox')[0]).not.toBeChecked();
});
