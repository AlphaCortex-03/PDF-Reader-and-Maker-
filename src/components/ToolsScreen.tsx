import React from 'react';
import { ALL_TOOLS } from '../constants/tools';
import { useApp } from '../context/AppContext';
import { SquircleIcon } from './SquircleIcon';

export const ToolsScreen: React.FC = () => {
  const { openTool } = useApp();

  return (
    <div className="screen-in space-y-4">
      <header className="pt-1">
        <h1 className="text-[19px] font-extrabold leading-tight">Tools</h1>
        <small className="block text-[11.5px] font-medium text-[var(--mut)]">
          {ALL_TOOLS.length} tools, all on-device
        </small>
      </header>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5">
        {ALL_TOOLS.map((tool) => (
          <button
            key={tool.id}
            onClick={() => openTool(tool.id)}
            className="flex items-center gap-3 p-3 rounded-[20px] gl text-left tactile hover-lift min-h-[68px]"
          >
            <SquircleIcon icon={tool.icon} color={tool.color} size={40} />
            <div className="min-w-0 flex-1">
              <b className="block text-[13px] font-bold truncate">{tool.name}</b>
              <small className="block text-[10.5px] text-[var(--mut)] truncate">
                {tool.subtitle}
              </small>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};
