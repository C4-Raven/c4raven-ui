import { useFeatures } from '../../features';
import RadioNetworkPage, { RadioNetworkUnavailable } from './RadioNetworkPage';

/**
 * Admin page "Radio network" (/network). Hidden in TAK Server mode, where the TAK Server
 * holds the device connections: the nav item and the area switch are hidden too, and the API
 * answers 404 not_available (which the page also handles, for a stale cached answer).
 */
export default function RadioNetwork() {
    const features = useFeatures();
    if (features?.takServer) { return <RadioNetworkUnavailable />; }
    return <RadioNetworkPage />;
}
