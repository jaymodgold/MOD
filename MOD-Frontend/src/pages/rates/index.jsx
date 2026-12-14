import { useParams } from 'react-router';
import BullionRates from './bullion';
import JewelleryRates from './jewellery';

// /<module>/metal-rates: bullion buy/sell per session, or jewellery per-karat sheet.
export default function MetalRates() {
  const { module } = useParams();
  return module === 'jewellery' ? <JewelleryRates /> : <BullionRates />;
}
