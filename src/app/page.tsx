'use client';

import { useState, useEffect, useMemo } from 'react';

type Chat = { id: string; name: string; isGroup: boolean; isCommunity?: boolean; unreadCount: number; phone?: string; lastMessage?: string; };

const normalizeText = (value: string | undefined) => (value || '')
  .toLowerCase()
  .normalize('NFKC')
  .replace(/\s+/g, '');

const normalizeDigits = (value: string | undefined) => (value || '').replace(/\D/g, '');

const getChatPhone = (chat: Chat) => chat.phone || chat.id.split('@')[0];

const getChatMergeKey = (chat: Chat) => {
  if (chat.isGroup) return `id:${chat.id}`;

  const digits = normalizeDigits(getChatPhone(chat));
  if (digits.length >= 6) return `phone:${digits}`;

  const name = normalizeText(chat.name);
  return name ? `name:${name}` : `id:${chat.id}`;
};

const getSearchTokens = (query: string) => query
  .trim()
  .toLowerCase()
  .normalize('NFKC')
  .split(/\s+/)
  .filter(Boolean);

const chatMatchesSearch = (chat: Chat, query: string) => {
  const tokens = getSearchTokens(query);
  if (tokens.length === 0) return true;

  const textHaystack = normalizeText(`${chat.name} ${chat.lastMessage || ''} ${chat.id}`);
  const digitHaystack = normalizeDigits(`${getChatPhone(chat)} ${chat.id}`);

  return tokens.every((token) => {
    const textToken = normalizeText(token);
    const digitToken = normalizeDigits(token);

    return textHaystack.includes(textToken) || (digitToken.length > 0 && digitHaystack.includes(digitToken));
  });
};

export default function WhatsAppSender() {
  const [status, setStatus] = useState<'DISCONNECTED' | 'AUTHENTICATING' | 'READY'>('DISCONNECTED');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [logs, setLogs] = useState<{time: number; type: string; msg: string}[]>([]);
  const [queueLength, setQueueLength] = useState(0);
  
  const [chats, setChats] = useState<Chat[]>([]);
  const [customContacts, setCustomContacts] = useState<Chat[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [activeTab, setActiveTab] = useState<'groups' | 'contacts'>('groups');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLeftPanelCollapsed, setIsLeftPanelCollapsed] = useState(false);
  const [isImportCollapsed, setIsImportCollapsed] = useState(true);
  const [selectedChats, setSelectedChats] = useState<Set<string>>(new Set());
  const [customNumber, setCustomNumber] = useState('');
  
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [sendResult, setSendResult] = useState<string | null>(null);

  const [delayMode, setDelayMode] = useState<'random' | 'fixed'>('random');
  const [delayRandomMin, setDelayRandomMin] = useState(5);
  const [delayRandomMax, setDelayRandomMax] = useState(10);
  const [delayFixed, setDelayFixed] = useState(5);

  const scanChats = async (isBackground = false) => {
    if (!isBackground) setIsScanning(true);
    try {
      const res = await fetch('/api/chats');
      const data = await res.json();
      if (data.chats) {
        setChats(data.chats);
      }
    } catch (err) {
      console.error('Failed to scan directories', err);
    } finally {
      if (!isBackground) setIsScanning(false);
    }
  };

  // Poll status & automatically scan for contacts
  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/status');
        const data = await res.json();
        setStatus(data.status);
        setQrCode(data.qr);
        if (data.logs) setLogs(data.logs);
        if (data.queueLength !== undefined) setQueueLength(data.queueLength);
        
        if (data.status === 'READY' && chats.length === 0 && !isScanning) {
          scanChats();
        }
      } catch (err) {
        console.error('Failed to fetch status', err);
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 3000);
    return () => clearInterval(interval);
  }, [chats.length, isScanning]);

  // Auto-refresh chats every 30 seconds
  useEffect(() => {
    if (status !== 'READY') return;
    const chatInterval = setInterval(() => {
      if (!isScanning) scanChats(true);
    }, 30000);
    return () => clearInterval(chatInterval);
  }, [status, isScanning]);

  const allChats = useMemo(() => {
    const map = new Map<string, Chat>();
    [...chats, ...customContacts].forEach((chat) => {
      const key = getChatMergeKey(chat);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, chat);
        return;
      }

      map.set(key, {
        ...existing,
        ...chat,
        id: chat.id.endsWith('@c.us') ? chat.id : existing.id,
        phone: chat.id.endsWith('@c.us') ? getChatPhone(chat) : getChatPhone(existing),
        lastMessage: existing.lastMessage || chat.lastMessage,
        unreadCount: Math.max(existing.unreadCount || 0, chat.unreadCount || 0),
      });
    });

    return Array.from(map.values());
  }, [chats, customContacts]);

  const filteredData = useMemo(() => {
    return allChats.filter((chat) => {
      const matchesTab = activeTab === 'groups' ? chat.isGroup : !chat.isGroup;
      return matchesTab && chatMatchesSearch(chat, searchQuery);
    });
  }, [allChats, activeTab, searchQuery]);

  const toggleSelection = (id: string) => {
    const newSelection = new Set(selectedChats);
    if (newSelection.has(id)) newSelection.delete(id);
    else newSelection.add(id);
    setSelectedChats(newSelection);
  };

  const selectAllFiltered = () => {
    const newSelection = new Set(selectedChats);
    filteredData.forEach(c => newSelection.add(c.id));
    setSelectedChats(newSelection);
  };

  const clearSelection = () => {
    const newSelection = new Set(selectedChats);
    filteredData.forEach(c => newSelection.delete(c.id));
    setSelectedChats(newSelection);
  };

  const handleAddCustomNumber = () => {
    if (!customNumber.trim()) return;
    
    const lines = customNumber.split('\n');
    const newSyntheticChats: Chat[] = [];
    const idsToSelect: string[] = [];

    lines.forEach(line => {
      let cleanNumber = line.replace(/\D/g, '');
      if (!cleanNumber) return;

      // Convert Malaysian local format (01X) to international (601X)
      if (cleanNumber.startsWith('0')) {
        cleanNumber = '60' + cleanNumber.substring(1);
      }

      const newId = `${cleanNumber}@c.us`;
      idsToSelect.push(newId);
      
      // Check if it already exists in the combined list or the newly parsing batch
      const exists = allChats.find(c => getChatMergeKey(c) === 'phone:' + cleanNumber) || newSyntheticChats.find(c => getChatMergeKey(c) === 'phone:' + cleanNumber);
      if (!exists) {
        newSyntheticChats.push({
          id: newId,
          name: `+${cleanNumber}`,
          isGroup: false,
          unreadCount: 0,
          phone: cleanNumber
        });
      }
    });

    if (newSyntheticChats.length > 0) {
      setCustomContacts(prev => [...newSyntheticChats, ...prev]);
    }
    
    // Select them all
    const newSelection = new Set(selectedChats);
    idsToSelect.forEach(id => newSelection.add(id));
    setSelectedChats(newSelection);
    setCustomNumber('');
    setActiveTab('contacts'); // Switch to contacts tab so they can see them
  };

  const handleSend = async () => {
    if (selectedChats.size === 0 || (!message && files.length === 0)) return;
    
    setIsSending(true);
    setSendResult(null);

    const formData = new FormData();
    formData.append('targets', JSON.stringify(Array.from(selectedChats)));
    formData.append('message', message);
    files.forEach(f => formData.append('files', f));
    
    const delayConfig = {
      mode: delayMode,
      min: delayRandomMin,
      max: delayRandomMax,
      fixed: delayFixed
    };
    formData.append('delayConfig', JSON.stringify(delayConfig));

    try {
      const res = await fetch('/api/send', { method: 'POST', body: formData });
      const data = await res.json();
      
      if (data.success) {
        setSendResult(`成功将 ${data.queued} 条消息加入队列，正在根据防封延迟逐条发送...`);
        setMessage('');
        setFiles([]);
        setSelectedChats(new Set());
      } else {
        setSendResult(`发送错误: ${data.error}`);
      }
    } catch {
      setSendResult('系统错误: 提交群发任务失败。');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="dashboard" style={{ gridTemplateColumns: isLeftPanelCollapsed ? '50px 1fr 380px' : '280px 1fr 380px', transition: 'grid-template-columns 0.3s ease' }}>
      
      {/* LEFT PANEL: SYSTEM STATUS */}
      <aside className="panel" style={{ borderRightWidth: '1px' }}>
        {isLeftPanelCollapsed ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', paddingTop: '1.5rem', gap: '1.5rem' }}>
            <button 
              onClick={() => setIsLeftPanelCollapsed(false)} 
              style={{ background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '6px', cursor: 'pointer', padding: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              title="展开系统工作区"
            >
              ▶
            </button>
            <div className={`status-dot ${status.toLowerCase()}`} title={`状态: ${status}`} style={{ margin: '0' }}></div>
          </div>
        ) : (
          <>
            <div className="panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <div>
                <h2>教务发送系统</h2>
                <p>系统工作区</p>
              </div>
              <button 
                onClick={() => setIsLeftPanelCollapsed(true)} 
                style={{ background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '4px', cursor: 'pointer', padding: '0.2rem 0.5rem', fontSize: '0.8rem', color: 'var(--text-secondary)' }}
                title="收起工作区"
              >
                ◀
              </button>
            </div>
            <div className="panel-content">
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                  <label style={{ margin: 0 }}>WhatsApp 连接状态</label>
                  {status === 'READY' && (
                    <button 
                      onClick={async () => {
                        if (confirm('确定要退出当前 WhatsApp 账号吗？退出后需要重新扫码登录。')) {
                          await fetch('/api/logout', { method: 'POST' });
                        }
                      }}
                      style={{ background: '#fee2e2', color: 'var(--danger)', border: '1px solid #fca5a5', borderRadius: '4px', padding: '0.2rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', fontWeight: 600 }}
                    >
                      登出账号
                    </button>
                  )}
                </div>
                <div className="status-indicator" style={{ marginTop: 0 }}>
                  <div className={`status-dot ${status.toLowerCase()}`}></div>
                  <span>{status === 'READY' ? '已连接并同步' : status === 'AUTHENTICATING' ? (qrCode ? '等待扫码登录' : '正在生成二维码') : '未连接'}</span>
                </div>
              </div>

              {status === 'AUTHENTICATING' && (
                <div className="qr-box">
                  {qrCode ? (
                    <>
                      {/* eslint-disable-next-line @next/next/no-img-element -- QR code is a short-lived data URL from qrcode. */}
                      <img src={qrCode} alt="WhatsApp Login" />
                      <p style={{ marginTop: '0.5rem', fontSize: '0.85rem', color: '#000' }}>请使用 WhatsApp 扫码登录</p>
                    </>
                  ) : (
                    <>
                      <div className="spinner" style={{ margin: '0 auto 0.75rem' }}></div>
                      <p style={{ fontSize: '0.85rem', color: '#000' }}>正在生成登录二维码，请稍等...</p>
                    </>
                  )}
                </div>
              )}
              {status === 'READY' && (
                <div className="form-group" style={{ marginTop: '2rem', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <label style={{ margin: 0 }}>系统实时日志</label>
                    {queueLength > 0 && <span style={{ fontSize: '0.75rem', background: 'var(--warning)', color: 'white', padding: '2px 6px', borderRadius: '10px', fontWeight: 'bold' }}>{queueLength} 条排队中</span>}
                  </div>
                  <div style={{ background: '#f1f5f9', border: '1px solid var(--border-color)', padding: '0.75rem', borderRadius: '6px', fontSize: '0.8rem', fontFamily: 'monospace', flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    {logs.length === 0 ? <span style={{ color: 'var(--text-secondary)' }}>暂无日志...</span> : logs.map((log, i) => (
                      <div key={i} style={{ color: log.type === 'error' ? 'var(--danger)' : log.type === 'sent' ? 'var(--success)' : log.type === 'pending' ? 'var(--warning)' : 'var(--text-primary)' }}>
                        <span style={{ color: 'var(--text-secondary)', marginRight: '4px' }}>[{new Date(log.time).toLocaleTimeString()}]</span>
                        {log.msg}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
        </>
        )}
      </aside>

      {/* CENTER PANEL: COMPOSER */}
      <main className="panel" style={{ borderRightWidth: '1px' }}>
        <div className="panel-header">
          <h2>群发消息编辑器</h2>
          <p>在此编辑新的公告或发送学生报告</p>
        </div>
        <div className="panel-content">
          <div className="form-group">
            <label>消息内容 / 图片文案</label>
            <textarea 
              placeholder="请在此输入您要发送的文字消息或图片说明文案..."
              value={message}
              onChange={e => setMessage(e.target.value)}
              disabled={status !== 'READY'}
            ></textarea>
          </div>

          <div className="form-group">
            <label>添加附件 (学生报告 / 图片)</label>
            <div className="file-drop" style={{ padding: '1rem' }}>
              <input 
                type="file" 
                multiple
                onChange={e => {
                  if (e.target.files && e.target.files.length > 0) {
                    const newFiles = Array.from(e.target.files);
                    setFiles(prev => [...prev, ...newFiles]);
                  }
                  e.target.value = ''; // Reset input to allow selecting same file again
                }}
                disabled={status !== 'READY'}
              />
              {files.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.5rem' }}>
                  {files.map((f, i) => (
                    <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-app)', padding: '0.5rem 1rem', borderRadius: '4px', border: '1px solid var(--border-color)', position: 'relative', zIndex: 10 }}>
                      <span style={{ color: 'var(--primary)', fontWeight: 500, fontSize: '0.85rem' }}>
                        📁 {f.name} ({(f.size / 1024 / 1024).toFixed(2)} MB)
                      </span>
                      <button 
                        onClick={(e) => { e.preventDefault(); setFiles(files.filter((_, idx) => idx !== i)); }}
                        style={{ background: 'none', border: 'none', color: 'var(--danger)', cursor: 'pointer', fontWeight: 'bold' }}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: '0.5rem' }}>点击或拖拽添加更多文件</div>
                </div>
              ) : (
                <div style={{ padding: '1rem 0' }}>点击或拖拽文件到此处上传</div>
              )}
            </div>
          </div>

          <div className="form-group">
            <label>防封号发送间隔设置</label>
            <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center', fontSize: '0.9rem', marginBottom: '0.75rem' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', margin: 0, cursor: 'pointer' }}>
                <input type="radio" name="delayMode" checked={delayMode === 'random'} onChange={() => setDelayMode('random')} />
                随机间隔 (推荐)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', margin: 0, cursor: 'pointer' }}>
                <input type="radio" name="delayMode" checked={delayMode === 'fixed'} onChange={() => setDelayMode('fixed')} />
                固定间隔
              </label>
            </div>
            
            {delayMode === 'random' ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input type="number" value={delayRandomMin} onChange={e => setDelayRandomMin(Number(e.target.value))} style={{ width: '80px', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)' }} min="1" />
                <span>到</span>
                <input type="number" value={delayRandomMax} onChange={e => setDelayRandomMax(Number(e.target.value))} style={{ width: '80px', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)' }} min="2" />
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>秒</span>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input type="number" value={delayFixed} onChange={e => setDelayFixed(Number(e.target.value))} style={{ width: '80px', padding: '0.5rem', borderRadius: '4px', border: '1px solid var(--border-color)' }} min="1" />
                <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>秒</span>
              </div>
            )}
          </div>

          <div style={{ marginTop: 'auto', paddingTop: '1rem' }}>
            <button 
              className="btn-submit"
              onClick={handleSend}
              disabled={status !== 'READY' || isSending || selectedChats.size === 0 || (!message && files.length === 0)}
            >
              {isSending ? '正在提交任务...' : `立即群发 (已选 ${selectedChats.size} 人)`}
            </button>
            {sendResult && (
              <div style={{ marginTop: '1rem', padding: '1rem', background: 'var(--primary-bg)', color: 'var(--primary)', borderRadius: '6px', fontSize: '0.9rem', border: '1px solid var(--primary)' }}>
                {sendResult}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* RIGHT PANEL: DIRECTORY SCANNER */}
      <aside className="panel">
        <div className="panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <h2>通讯录扫描与选择</h2>
            <p>群发目标管理</p>
          </div>
          {status === 'READY' && (
            <button 
              onClick={() => scanChats(false)} 
              disabled={isScanning}
              title="强制刷新联系人列表"
              style={{ background: 'var(--bg-hover)', color: 'var(--primary)', border: '1px solid var(--border-color)', borderRadius: '6px', width: '30px', height: '30px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem', cursor: 'pointer', transition: 'all 0.2s' }}
            >
              <span style={{ display: 'inline-block', animation: isScanning ? 'spin 1s linear infinite' : 'none' }}>
                ↻
              </span>
            </button>
          )}
        </div>
        
        <div className="tabs">
          <button className={`tab ${activeTab === 'groups' ? 'active' : ''}`} onClick={() => setActiveTab('groups')}>
            群组
          </button>
          <button className={`tab ${activeTab === 'contacts' ? 'active' : ''}`} onClick={() => setActiveTab('contacts')}>
            联系人
          </button>
        </div>

        <div className="panel-content" style={{ display: 'flex', flexDirection: 'column' }}>
          {status !== 'READY' ? (
            <div className="scanning-indicator">
              等待 WhatsApp 连接...
            </div>
          ) : isScanning ? (
            <div className="scanning-indicator">
              <div className="spinner"></div>
              正在扫描 WhatsApp 通讯录...
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1rem', background: 'var(--bg-app)', padding: '0.75rem', borderRadius: '6px', border: '1px solid var(--border-color)' }}>
                <div 
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
                  onClick={() => setIsImportCollapsed(!isImportCollapsed)}
                >
                  <label style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--primary)', margin: 0, cursor: 'pointer' }}>批量导入联系人</label>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{isImportCollapsed ? '▼ 展开' : '▲ 收起'}</span>
                </div>
                
                {!isImportCollapsed && (
                  <>
                    <textarea 
                      className="search-input" 
                      style={{ marginBottom: 0, resize: 'vertical', minHeight: '80px', fontFamily: 'monospace', fontSize: '0.85rem' }}
                      placeholder="请在此粘贴电话号码 (每行一个)&#10;例如: 0141234567&#10;0129876543" 
                      value={customNumber}
                      onChange={e => setCustomNumber(e.target.value)}
                    />
                    <button 
                      onClick={handleAddCustomNumber}
                      style={{ background: 'var(--primary)', color: 'white', border: 'none', borderRadius: '4px', padding: '0.5rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
                    >
                      导入并勾选
                    </button>
                  </>
                )}
              </div>

              <input 
                type="text" 
                className="search-input" 
                placeholder={activeTab === 'groups' ? '搜索群组...' : '搜索联系人...'} 
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              
              <div className="list-controls">
                <span>共找到 {filteredData.length} 个目标</span>
                <div>
                  <button onClick={selectAllFiltered} style={{ marginRight: '1rem' }}>全选</button>
                  <button onClick={clearSelection} style={{ color: 'var(--text-secondary)' }}>清空</button>
                </div>
              </div>

              <div className="contact-list" style={{ flex: 1, overflowY: 'auto' }}>
                {filteredData.length === 0 ? (
                  <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '2rem 0' }}>未找到匹配的结果。</div>
                ) : (
                  filteredData.map(chat => (
                    <label key={chat.id} className={`contact-item ${selectedChats.has(chat.id) ? 'selected' : ''}`}>
                      <input 
                        type="checkbox" 
                        checked={selectedChats.has(chat.id)}
                        onChange={() => toggleSelection(chat.id)}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                        <span className="contact-name">{chat.name}</span>
                        {(chat.phone || chat.lastMessage) && (
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: '2px' }}>
                            {chat.phone && !chat.isGroup ? `+${chat.phone.split('@')[0]} ` : ''}
                            {chat.lastMessage ? `- ${chat.lastMessage}` : ''}
                          </span>
                        )}
                      </div>
                      <span className="contact-type" style={{ 
                        marginLeft: 'auto', 
                        flexShrink: 0, 
                        background: chat.isCommunity ? 'var(--warning)' : 'var(--bg-app)', 
                        color: chat.isCommunity ? '#fff' : 'var(--text-secondary)',
                        borderColor: chat.isCommunity ? 'var(--warning)' : 'var(--border-color)',
                        fontWeight: chat.isCommunity ? 'bold' : 'normal'
                      }}>
                        {chat.isCommunity ? '社' : chat.isGroup ? '群' : '私'}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}





