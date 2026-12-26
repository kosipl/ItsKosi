import { createBookingHandler } from '../server/booking.js';
import { sendBookingMail } from '../server/mail.js';

export default createBookingHandler({ sendMail: sendBookingMail });
