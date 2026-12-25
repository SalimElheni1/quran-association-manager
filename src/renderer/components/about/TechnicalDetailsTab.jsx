import React from 'react';
import { Card, Row, Col } from 'react-bootstrap';
import CogsIcon from '../icons/CogsIcon';
import UpdateChecker from './UpdateChecker';
import releaseNotes from '@renderer/data/releaseNotes';

/** The day a version was released, as in its notes («ما الجديد»); null without notes. */
const releaseDate = (version) => {
  const date = releaseNotes[version]?.date;
  if (!date) return null;
  return new Date(date).toLocaleDateString('ar-TN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

const TechnicalDetailsTab = ({ appVersion, projectInfo }) => {
  const releasedOn = releaseDate(appVersion);

  return (
    <Row>
      <Col md={12} className="mb-4">
        <Card>
          <Card.Header as="h5">
            <CogsIcon className="me-2" />
            تقنيات التطوير
          </Card.Header>
          <Card.Body>
            <p>
              <strong>الواجهة الأمامية:</strong> React مع React Bootstrap
            </p>
            <p>
              <strong>النظام الخلفي:</strong> Electron.js
            </p>
            <p>
              <strong>قاعدة البيانات:</strong> SQLite مع تشفير البيانات
            </p>
            <p>
              <strong>لغة البرمجة:</strong> JavaScript
            </p>
            <p>
              <strong>نظام التصميم:</strong> Bootstrap 5 مع دعم RTL
            </p>
            <hr />
            <p>
              <strong>النسخة الحالية:</strong> {appVersion}
            </p>
            {releasedOn && (
              <p>
                <strong>تاريخ الإصدار:</strong> {releasedOn}
              </p>
            )}
            <UpdateChecker />
            <hr />
            <p>
              <strong>المشروع على GitHub:</strong>
            </p>
            <a href={projectInfo.github} target="_blank" rel="noopener noreferrer">
              {projectInfo.github}
            </a>
          </Card.Body>
        </Card>
      </Col>
    </Row>
  );
};

export default TechnicalDetailsTab;
