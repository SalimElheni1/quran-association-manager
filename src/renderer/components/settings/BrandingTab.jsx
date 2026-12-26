import React, { useState } from 'react';
import { Button, Col, Form, Image, InputGroup, Row, Spinner } from 'react-bootstrap';
import { toast } from 'react-toastify';

/** One logo: its button, path and preview. `onChange(path)` is called with an uploaded one. */
const LogoField = ({ label, logoPath, onChange }) => {
  const [isUploading, setIsUploading] = useState(false);

  const chooseLogo = async () => {
    setIsUploading(true);
    try {
      const response = await window.electronAPI.uploadLogo();
      if (response.success) {
        onChange(response.path);
        toast.success('تم تحميل الشعار بنجاح.');
      } else if (response.message !== 'No file selected.') {
        toast.error(`فشل تحميل الشعار: ${response.message}`);
      }
    } catch (err) {
      toast.error(`حدث خطأ أثناء تحميل الشعار: ${err.message}`);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <Form.Group className="mb-4">
      <Form.Label>{label}</Form.Label>
      <InputGroup>
        <Button variant="outline-primary" onClick={chooseLogo} disabled={isUploading}>
          {isUploading ? <Spinner size="sm" /> : 'تحميل...'}
        </Button>
        <Form.Control type="text" value={logoPath || ''} readOnly />
      </InputGroup>
      {logoPath && (
        <div className="mt-3 p-2 border rounded text-center bg-light">
          <Image
            src={`safe-image://${logoPath}`}
            style={{ maxHeight: '120px', maxWidth: '100%' }}
          />
        </div>
      )}
    </Form.Group>
  );
};

/** The two logos of the association; `setValue(name, value)` changes a setting. */
const BrandingTab = ({ settings, setValue }) => (
  <Row>
    <Col md={6}>
      <LogoField
        label="شعار الجمعية الوطنية"
        logoPath={settings.national_logo_path}
        onChange={(path) => setValue('national_logo_path', path)}
      />
    </Col>
    <Col md={6}>
      <LogoField
        label="شعار الفرع المحلي"
        logoPath={settings.regional_local_logo_path}
        onChange={(path) => setValue('regional_local_logo_path', path)}
      />
    </Col>
  </Row>
);

export default BrandingTab;
