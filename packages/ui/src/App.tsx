import React from 'react';
import { ChatPanel } from './components/ChatPanel';
import { PanelToolbar } from './components/PanelToolbar';
import { TaskBoard } from './components/TaskBoard';
import { AgentEditor } from './components/AgentEditor';
import { SystemLog } from './components/SystemLog';
import { AgentPulseBoard } from './components/AgentPulseBoard';
import { OfficeStatusBanner } from './components/OfficeStatusBanner';
import { TaskCompletedCard } from './components/TaskCompletedCard';
import { SettingsPanel } from './components/SettingsPanel';
import { ConnectionBanner } from './components/ConnectionBanner';
import { FileActivityPanel } from './components/FileActivityPanel';

import { LevelSwitcher } from './components/LevelSwitcher';
import { LeadBoard } from './components/LeadBoard';
import { UsagePanel } from './components/UsagePanel';

export function App() {
    return (
        <>
            <div style={{ position: 'absolute', bottom: 20, left: 20, color: 'white', backgroundColor: 'rgba(10,10,30,0.85)', padding: '12px 16px', borderRadius: '10px', zIndex: 10, border: '1px solid rgba(108,92,231,0.3)' }}>
                <h1 style={{ margin: 0, fontSize: '18px', display: 'flex', alignItems: 'center', gap: 8 }}>🏢 AgentOffice</h1>
                <p style={{ margin: '4px 0 0', opacity: 0.6, fontSize: '11px' }}>Multi-agent office on Claude (Opus / Sonnet / Haiku)</p>
            </div>
            <ChatPanel />
            <PanelToolbar />
            <TaskBoard />
            <AgentEditor />
            <SystemLog />
            <AgentPulseBoard />
            <FileActivityPanel />
            <OfficeStatusBanner />
            <ConnectionBanner />
            <TaskCompletedCard />
            <SettingsPanel />
            <LevelSwitcher />
            <LeadBoard />
            <UsagePanel />
        </>
    );
}
