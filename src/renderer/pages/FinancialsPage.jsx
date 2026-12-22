import React, { useState } from 'react';
import { Tabs, Tab, Container, Card } from 'react-bootstrap';
import FinancialDashboard from './FinancialDashboard';
import IncomePage from './IncomePage';
import StudentFeesTab from '@renderer/components/financial/StudentFeesTab';
import ExpensesPage from './ExpensesPage';
import AccountsPage from './AccountsPage';
import InventoryTab from '@renderer/components/financial/InventoryTab';
import FinancialReportsTab from '@renderer/components/financial/FinancialReportsTab';

function FinancialsPage() {
  const [activeTab, setActiveTab] = useState('dashboard');

  return (
    <Container fluid className="p-4">
      <Card>
        <Card.Header as="h2" className="text-center">
          الشؤون المالية
        </Card.Header>
        <Card.Body>
          {/* A tab loads its data when first opened, not all seven at once. */}
          <Tabs
            activeKey={activeTab}
            onSelect={setActiveTab}
            id="financials-tabs"
            className="mb-3"
            mountOnEnter
          >
            <Tab eventKey="dashboard" title="لوحة التحكم">
              <FinancialDashboard />
            </Tab>
            <Tab eventKey="income" title="المداخيل">
              <IncomePage />
            </Tab>
            <Tab eventKey="student-fees" title="رسوم الطلاب">
              <StudentFeesTab />
            </Tab>
            <Tab eventKey="expenses" title="المصاريف">
              <ExpensesPage />
            </Tab>
            <Tab eventKey="accounts" title="إدارة الفئات">
              <AccountsPage />
            </Tab>
            <Tab eventKey="inventory" title="الجرد">
              <InventoryTab />
            </Tab>
            <Tab eventKey="reports" title="التقارير المالية">
              <FinancialReportsTab />
            </Tab>
          </Tabs>
        </Card.Body>
      </Card>
    </Container>
  );
}

export default FinancialsPage;
