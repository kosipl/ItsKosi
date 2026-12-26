// Shared by the homepage and the standalone booking page.
window.KosiBooking = {
  async submit(component, event) {
    event.preventDefault();
    if (component.state.submitting) return;
    const form = event.currentTarget;
    if (!form.reportValidity()) return;

    const fields = new FormData(form);
    const payload = Object.fromEntries(
      ['name', 'email', 'event_type', 'event_date', 'message', '_honey']
        .map((key) => [key, String(fields.get(key) || '').trim()])
    );

    component.setState({ submitting: true, submitError: false });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch('/api/booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const result = await response.json();
      if (!response.ok || result.success !== true) throw new Error('Inquiry not accepted');
      form.reset();
      component.setState({ sent: true, submitting: false, submitError: false });
    } catch (_) {
      // Keep every field intact so visitors can retry or email directly.
      component.setState({ submitting: false, submitError: true });
    } finally {
      clearTimeout(timeout);
    }
  },
};
