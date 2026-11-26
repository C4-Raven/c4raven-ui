// Import first in a test whose modules translate labels when they load
import i18n from 'i18next';

void i18n.init({ lng: 'en', resources: {}, interpolation: { escapeValue: false } });
