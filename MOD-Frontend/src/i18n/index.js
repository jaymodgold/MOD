import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import en from './en';
import fr from './fr';
import shellEn from './shell.en';
import shellFr from './shell.fr';
import dashEn from './dashboard.en';
import dashFr from './dashboard.fr';
import apprEn from './approvals.en';
import apprFr from './approvals.fr';
import setupEn from './setup.en';
import setupFr from './setup.fr';
import ratesEn from './rates.en';
import ratesFr from './rates.fr';
import partiesEn from './parties.en';
import partiesFr from './parties.fr';
import agentsEn from './agents.en';
import agentsFr from './agents.fr';
import catsEn from './categories.en';
import catsFr from './categories.fr';
import recEn from './reception.en';
import recFr from './reception.fr';
import labEn from './lab.en';
import labFr from './lab.fr';
import invEn from './invoices.en';
import invFr from './invoices.fr';
import payEn from './payments.en';
import payFr from './payments.fr';
import fixEn from './fixing.en';
import fixFr from './fixing.fr';
import swapEn from './swap.en';
import swapFr from './swap.fr';
import cashEn from './cash.en';
import cashFr from './cash.fr';
import ledEn from './ledger.en';
import ledFr from './ledger.fr';
import stockEn from './inventory.en';
import stockFr from './inventory.fr';
import trEn from './transfers.en';
import trFr from './transfers.fr';
import refEn from './refining.en';
import refFr from './refining.fr';
import repEn from './reports.en';
import repFr from './reports.fr';
import purEn from './purity.en';
import purFr from './purity.fr';
import delEn from './delivery.en';
import delFr from './delivery.fr';
import liEn from './ledger-import.en';
import liFr from './ledger-import.fr';
import jsEn from './jstock.en';
import jsFr from './jstock.fr';
import jcEn from './jcount.en';
import jcFr from './jcount.fr';
import wtEn from './weights.en';
import wtFr from './weights.fr';
import prEn from './partyrates.en';
import prFr from './partyrates.fr';
import shEn from './shipping.en';
import shFr from './shipping.fr';
import aiEn from './airead.en';
import aiFr from './airead.fr';
import crEn from './certread.en';
import crFr from './certread.fr';

// English by default; the user's choice is remembered in this browser.
i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: { en: { translation: { ...en, ...shellEn, ...dashEn, ...apprEn, ...setupEn, ...ratesEn, ...partiesEn, ...agentsEn, ...catsEn, ...recEn, ...labEn, ...invEn, ...payEn, ...fixEn, ...swapEn, ...cashEn, ...ledEn, ...stockEn, ...trEn, ...refEn, ...repEn, ...purEn, ...delEn, ...liEn, ...jsEn, ...jcEn, ...wtEn, ...prEn, ...shEn, ...aiEn, ...crEn } }, fr: { translation: { ...fr, ...shellFr, ...dashFr, ...apprFr, ...setupFr, ...ratesFr, ...partiesFr, ...agentsFr, ...catsFr, ...recFr, ...labFr, ...invFr, ...payFr, ...fixFr, ...swapFr, ...cashFr, ...ledFr, ...stockFr, ...trFr, ...refFr, ...repFr, ...purFr, ...delFr, ...liFr, ...jsFr, ...jcFr, ...wtFr, ...prFr, ...shFr, ...aiFr, ...crFr } } },
    fallbackLng: 'en',
    supportedLngs: ['en', 'fr'],
    interpolation: { escapeValue: false },
    detection: { order: ['localStorage'], lookupLocalStorage: 'mod-lang', caches: ['localStorage'] },
  });

i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng;
});

export default i18n;
