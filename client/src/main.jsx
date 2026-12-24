import { createRoot } from 'react-dom/client';
import Console from './Console';
import CustomerChat from './CustomerChat';
import './styles.css';

const chat = window.location.pathname.match(/^\/chat\/([\w-]+)$/);
createRoot(document.getElementById('root')).render(chat ? <CustomerChat token={chat[1]} /> : <Console />);
