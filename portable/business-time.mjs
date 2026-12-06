import moment from 'moment-timezone/moment-timezone.js';
import zone from 'portable:timezone';

moment.tz.add(zone);
const inSaoPaulo = value => moment(value).tz('America/Sao_Paulo');
export const businessDate = (value = new Date()) => inSaoPaulo(value).format('YYYY-MM-DD');
export const businessHour = value => inSaoPaulo(value).format('HH');
