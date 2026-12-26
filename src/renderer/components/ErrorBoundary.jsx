import React from 'react';
import { Alert, Button } from 'react-bootstrap';
import { error as logError } from '@renderer/utils/logger';

/**
 * Shows a message in place of a page that fails to draw. Without it React removes the whole
 * window, the menu included, until the app is restarted.
 * Give it the page's address as `key`: opening another page then clears the message.
 */
class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err, info) {
    logError('A page failed to draw:', err, info?.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Alert variant="danger" className="m-4 text-center">
        <Alert.Heading>تعذر عرض هذه الصفحة</Alert.Heading>
        <p>حدث خطأ غير متوقع. لم تتأثر البيانات المحفوظة، ويمكنك فتح صفحة أخرى من القائمة.</p>
        <Button variant="outline-danger" onClick={() => this.setState({ failed: false })}>
          إعادة المحاولة
        </Button>
      </Alert>
    );
  }
}

export default ErrorBoundary;
