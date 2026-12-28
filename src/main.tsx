import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import '@fontsource-variable/inter';
import '@fontsource-variable/plus-jakarta-sans';
import './index.css';
import { applyInsets } from './services/native';

applyInsets();

createRoot(document.getElementById('root')!).render(<App />);
