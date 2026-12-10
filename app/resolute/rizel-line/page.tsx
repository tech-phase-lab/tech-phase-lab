import type {Metadata} from 'next';
import OwnerLineForm from './form';
export const metadata:Metadata={title:'RESOLUTE | リゼルの一言',robots:{index:false,follow:false},referrer:'no-referrer'};
/** The owner's RIZEL line for one Shock Gauge edition (owner, Dec 11), opened from the owner mail (#t=…, that day) or the bookmark
 * (#k=…, any day). No sign-in: the link in the URL fragment (never sent to a server log) is the authorization, checked by resolute-api. */
export default function Page(){return <OwnerLineForm/>;}
