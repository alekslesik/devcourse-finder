import Finder from '../finder';
import {socialMetadata} from '../../lib/social-metadata';

export const metadata = socialMetadata('AI — DevCourseFinder', 'Сравните курсы по нейросетям, AI-агентам и вайб-кодингу.', '/ai');

export default function Page() {
  return <Finder initialTrack="ai"/>;
}
