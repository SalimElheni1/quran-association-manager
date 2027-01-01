import React, { useState, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@renderer/contexts/AuthContext';
import {
  Container,
  Row,
  Col,
  Card,
  Form,
  Button,
  Spinner,
  Alert,
  Tabs,
  Tab,
} from 'react-bootstrap';
import { toast } from 'react-toastify';
import AgeGroupsTab from '@renderer/components/settings/AgeGroupsTab';
import AssociationTab from '@renderer/components/settings/AssociationTab';
import BrandingTab from '@renderer/components/settings/BrandingTab';
import FeesTab from '@renderer/components/settings/FeesTab';
import MakeBackupCard from '@renderer/components/settings/MakeBackupCard';
import { RestoreCard, RestoreDialogs } from '@renderer/components/settings/RestoreBackup';
import TransferKeyCard from '@renderer/components/settings/TransferKeyCard';
import { useBackupRestore } from '@renderer/components/settings/useBackupRestore';

// The association transfer key, named for what it does for the user.
const BACKUP_KEY_LABEL = 'رمز حماية النسخ الاحتياطية (رمز النقل)';

// What is saved for a box left empty: no fee, and the usual billing day.
const EMPTY_BOXES = { annual_fee: 0, standard_monthly_fee: 0, charge_generation_day: 25 };

const SettingsPage = () => {
  const { state } = useLocation();
  const { user } = useAuth();
  const isSuperadmin = !!user?.roles?.includes('Superadmin');
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [activeTab, setActiveTab] = useState(state?.defaultTab || 'association');
  const restore = useBackupRestore();

  useEffect(() => {
    const fetchInitialData = async () => {
      try {
        const settingsResponse = await window.electronAPI.getSettings();
        if (settingsResponse.success) {
          setSettings(settingsResponse.settings);
        } else {
          setError(settingsResponse.message);
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchInitialData();
  }, []);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setSettings({
      ...settings,
      [name]: type === 'checkbox' ? checked : value,
    });
  };

  /** Changes one setting on the page and returns the settings with it, to save them right away. */
  const setValue = (name, value) => {
    setSettings((prev) => ({ ...prev, [name]: value }));
    return { ...settings, [name]: value };
  };

  // Saves the settings now (all tabs). The backup tab's own buttons use it so staff do not have
  // to find «حفظ جميع التغييرات» at the bottom of the page.
  const saveSettings = async (nextSettings = settings) => {
    setIsSubmitting(true);
    try {
      const filled = Object.fromEntries(
        Object.entries(EMPTY_BOXES).filter(([name]) => nextSettings[name] === ''),
      );
      const filteredSettings = { ...nextSettings, ...filled };
      delete filteredSettings.adultAgeThreshold;
      delete filteredSettings.adult_age_threshold;
      const response = await window.electronAPI.updateSettings(filteredSettings);
      if (response.success) {
        setSettings((prev) => ({ ...prev, ...filled }));
        toast.success(response.message);
        if (response.warning) toast.warn(response.warning);
        window.dispatchEvent(new Event('settings-updated'));
      } else {
        toast.error(response.message);
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await saveSettings();
  };

  if (loading)
    return (
      <Container className="d-flex justify-content-center align-items-center vh-100">
        <Spinner animation="border" />
      </Container>
    );
  if (error)
    return (
      <Container>
        <Alert variant="danger">{error}</Alert>
      </Container>
    );

  return (
    <Container fluid="lg" className="py-4">
      <Row className="justify-content-center">
        <Col lg={11}>
          <Card className="shadow-sm">
            <Card.Header as="h4" className="text-center bg-primary text-white py-3">
              إعدادات النظام والنسخ الاحتياطي
            </Card.Header>
            <Card.Body className="p-4">
              <Form onSubmit={handleSubmit}>
                <Tabs
                  activeKey={activeTab}
                  onSelect={(k) => setActiveTab(k)}
                  className="mb-4 custom-tabs"
                  fill
                >
                  <Tab eventKey="association" title="بيانات الجمعية/الفرع">
                    <AssociationTab settings={settings} onChange={handleChange} />
                  </Tab>
                  <Tab eventKey="branding" title="الهوية البصرية">
                    <BrandingTab settings={settings} setValue={setValue} />
                  </Tab>
                  <Tab eventKey="general" title="إعدادات الرسوم">
                    <FeesTab settings={settings} onChange={handleChange} />
                  </Tab>
                  <Tab eventKey="age-groups" title="فئات عمرية">
                    <AgeGroupsTab />
                  </Tab>
                  <Tab eventKey="backup" title="النسخ الاحتياطي">
                    {/* The association transfer key: set at first setup, shown and changed
                        by the Superadmin with their password */}
                    <TransferKeyCard
                      label={BACKUP_KEY_LABEL}
                      hasKey={!!settings.has_transfer_key}
                      canManage={isSuperadmin}
                      onChanged={() => setSettings((prev) => ({ ...prev, has_transfer_key: true }))}
                    />

                    <MakeBackupCard
                      settings={settings}
                      onChange={handleChange}
                      setValue={setValue}
                      onSave={saveSettings}
                      isSaving={isSubmitting}
                      onBusyChange={setIsBackingUp}
                    />
                    {/* Restoring replaces every record, so only the Superadmin (db:import) */}
                    {isSuperadmin && (
                      <RestoreCard
                        restore={restore}
                        disabled={isBackingUp}
                        keyLabel={BACKUP_KEY_LABEL}
                      />
                    )}
                  </Tab>
                </Tabs>

                <div className="d-grid mt-4">
                  <Button variant="primary" type="submit" size="lg" disabled={isSubmitting}>
                    {isSubmitting ? <Spinner size="sm" className="me-2" /> : 'حفظ جميع التغييرات'}
                  </Button>
                </div>
              </Form>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      <RestoreDialogs restore={restore} />
    </Container>
  );
};

export default SettingsPage;
