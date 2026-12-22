/** How a student of the fees list stands: 'PAID', 'PARTIAL', 'UNPAID' or 'EXEMPT'. */
export const getStudentPaymentStatus = (student) => {
  const { balance, totalPaid, totalDue, fee_category } = student;

  if (fee_category === 'EXEMPT') {
    return 'EXEMPT';
  }

  if (balance <= 0) {
    return 'PAID';
  }

  if (totalPaid > 0 && totalPaid < totalDue) {
    return 'PARTIAL';
  }

  return 'UNPAID';
};

/** An exempt student has nothing to pay. */
export const isPaymentDisabled = (student) => {
  const status = getStudentPaymentStatus(student);
  return status === 'EXEMPT';
};

/** The students whose name and payment status match the search box and the filter. */
export const filterStudents = (students, { searchTerm, paymentStatusFilter }) => {
  return students.filter((student) => {
    // Search filter - case insensitive search by name
    const matchesSearch =
      searchTerm === '' || student.name.toLowerCase().includes(searchTerm.toLowerCase());

    // Payment status filter
    const status = getStudentPaymentStatus(student);
    let matchesStatus = true;

    switch (paymentStatusFilter) {
      case 'PAID':
        matchesStatus = status === 'PAID';
        break;
      case 'PARTIAL':
        matchesStatus = status === 'PARTIAL';
        break;
      case 'UNPAID':
        matchesStatus = status === 'UNPAID';
        break;
      case 'EXEMPT':
        matchesStatus = status === 'EXEMPT';
        break;
      case 'ARREARS':
        matchesStatus = student.previousYearsBalance > 0;
        break;
      case 'FEE_GROUP':
        matchesStatus = !!student.needsFeeGroupChoice;
        break;
      case 'ALL':
      default:
        matchesStatus = true;
        break;
    }

    return matchesSearch && matchesStatus;
  });
};
