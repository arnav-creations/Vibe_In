// --- 1. CONFIGURATION ---
// REPLACE THESE WITH YOUR ACTUAL SUPABASE KEYS
const SUPABASE_URL = 'https://tglljgqsnnmzsocavzuh.supabase.co';
const SUPABASE_KEY = 'sb_publishable_gdBy9WeswRMI_M3LhK1BKA_b5qIGtTo';

const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// --- 2. STATE ---
let currentUser = null;
let currentChatId = null;
let activeSubscription = null;
let selectedGroupMembers = []; 
let isAddingToGroup = false; // NEW: Tracks if we are adding someone to an existing group

// --- 3. INIT & AUTH (UNCHANGED) ---
async function init() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) {
        currentUser = session.user;
        await ensureProfileExists();
        showScreen('home');
        loadHomeData();
    }
    
    sb.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_IN') {
            currentUser = session.user;
            await ensureProfileExists();
            showScreen('home');
            loadHomeData();
        } else if (event === 'SIGNED_OUT') {
            window.location.reload();
        }
    });
}

function showScreen(name) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(`${name}-screen`).classList.add('active');
}

// Auth Handlers (Preserved exactly as requested)
const loginForm = document.getElementById('login-form');
const signupForm = document.getElementById('signup-form');
const toggleAuth = document.getElementById('toggle-auth');

toggleAuth.addEventListener('click', () => {
    loginForm.classList.toggle('hidden');
    signupForm.classList.toggle('hidden');
    toggleAuth.innerHTML = loginForm.classList.contains('hidden') ? 'Have an account? <span>Sign In</span>' : 'Don\'t have an account? <span>Create Account</span>';
});

signupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.signUp({
        email: document.getElementById('signup-email').value,
        password: document.getElementById('signup-password').value,
        options: { data: { username: document.getElementById('signup-username').value }, emailRedirectTo: window.location.origin }
    });
    if(error) alert(error.message); else alert("Check your email!");
});

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { error } = await sb.auth.signInWithPassword({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value
    });
    if(error) alert(error.message);
});

// --- 4. DATA & UI LOGIC ---

async function ensureProfileExists() {
    const { data } = await sb.from('profiles').select('id').eq('id', currentUser.id).single();
    if (!data) {
        await sb.from('profiles').insert({ 
            id: currentUser.id, 
            username: currentUser.user_metadata.username || 'User' 
        });
    }
}

async function loadHomeData() {
    const { data: profile } = await sb.from('profiles').select('*').eq('id', currentUser.id).single();
    if(profile) document.getElementById('my-username').textContent = profile.username;
    
    loadChats();
}

// --- 5. FALLING CONTACTS ANIMATION LOGIC ---
async function loadChats() {
    const container = document.getElementById('contacts-container');
    container.innerHTML = ''; 

    try {
        const { data: myParticipants, error: pError } = await sb
            .from('chat_participants')
            .select('chat_id')
            .eq('user_id', currentUser.id);

        if (pError) throw pError;
        
        if (!myParticipants || myParticipants.length === 0) {
            container.innerHTML = '<p style="color:#888; text-align:center; margin-top: 20px;">No chats yet. Search users to start one!</p>';
            return;
        }

        const chatIds = myParticipants.map(p => p.chat_id);

        const { data: chatsData, error: cError } = await sb
            .from('chats')
            .select(`
                id, 
                is_group, 
                group_name,
                chat_participants ( 
                    user_id, 
                    profiles ( username ) 
                )
            `)
            .in('id', chatIds);

        if (cError) throw cError;

        const formattedChats = chatsData.map(chat => {
            let displayName = "Unknown";
            
            if (chat.is_group) {
                displayName = chat.group_name || "Unnamed Group";
            } else {
                const otherParticipant = chat.chat_participants.find(p => p.user_id !== currentUser.id);
                if (otherParticipant && otherParticipant.profiles) {
                    displayName = otherParticipant.profiles.username;
                }
            }
            
            return {
                chat_id: chat.id,
                display_name: displayName,
                subtitle: chat.is_group ? 'Group Chat' : 'Direct Message',
                is_group: chat.is_group // NEW: Pass group status to UI
            };
        });

        formattedChats.forEach((chat, i) => {
            const block = document.createElement('div');
            block.className = 'contact-block';
            block.innerHTML = `
              <h3>${chat.display_name}</h3>
              <p>${chat.subtitle}</p>
            `;
            
            block.onclick = () => {
              block.classList.add('expanding'); 
              // NEW: Pass chat.is_group to openChat
              setTimeout(() => openChat(chat.chat_id, chat.display_name, chat.is_group), 300);
            };
            
            container.appendChild(block);
            setTimeout(() => block.classList.add('fall-in'), i * 150);
        });

    } catch (err) {
        console.error("Error loading chats:", err);
        container.innerHTML = '<p style="color:#ff4757; text-align:center;">Failed to load chats.</p>';
    }
}


// --- 6. OVERLAYS (Search, Group, Profile) ---
const overlays = document.querySelectorAll('.overlay');
document.querySelectorAll('.close-overlay').forEach(btn => btn.onclick = () => {
    overlays.forEach(o => o.classList.add('hidden'));
    isAddingToGroup = false; // Reset flag if they close the search
});

document.getElementById('open-profile').onclick = () => {
    document.getElementById('profile-overlay').classList.remove('hidden');
    document.getElementById('edit-username-input').value = document.getElementById('my-username').textContent;
};

document.getElementById('save-username-btn').onclick = async () => {
    const newName = document.getElementById('edit-username-input').value.trim();
    
    if (!newName) {
        alert("Username cannot be empty.");
        return;
    }

    const { error } = await sb.from('profiles')
        .update({ username: newName })
        .eq('id', currentUser.id);

    if (error) {
        // Postgres unique constraint error code is usually '23505'
        if (error.code === '23505' || error.message.includes('unique')) {
            alert("That username is already taken! Please choose another one.");
        } else {
            alert("Failed to update username: " + error.message);
        }
        return; // Stop here so the overlay stays open and they can try again
    }

    // If successful, close the overlay and reload the data
    document.getElementById('profile-overlay').classList.add('hidden');
    loadHomeData();
};

document.getElementById('logout-btn').onclick = async () => await sb.auth.signOut();

document.getElementById('delete-account-btn').onclick = async () => {
    if(confirm("Are you sure? This action cannot be undone.")) {
        const { error } = await sb.rpc('delete_user');
        if(error) alert("Error deleting account. Contact support.");
        else await sb.auth.signOut();
    }
};

// Search & Start Chat Logic
document.getElementById('open-search').onclick = () => {
    document.getElementById('search-overlay').classList.remove('hidden');
    document.getElementById('user-search').value = '';
    document.getElementById('search-results').innerHTML = '';
    document.getElementById('user-search').focus();
};

document.getElementById('user-search').addEventListener('input', async (e) => {
    const q = e.target.value;
    if(q.length < 3) return;
    
    // Completely secure: Only searches profiles (users), not groups!
    const { data } = await sb.from('profiles').select('*').ilike('username', `%${q}%`).limit(5);
    const res = document.getElementById('search-results');
    res.innerHTML = '';
    
    data.forEach(u => {
        if(u.id === currentUser.id) return;
        const div = document.createElement('div');
        div.innerHTML = `<span>${u.username}</span> <i class="ri-message-3-line"></i>`;
        div.onclick = () => handleUserSearchClick(u.id, u.username);
        res.appendChild(div);
    });
});

async function handleUserSearchClick(otherId, otherName) {
    // NEW LOGIC: If we opened the search to add to a group
    if (isAddingToGroup) {
        try {
            // Prevent adding duplicates
            const { data: existing } = await sb.from('chat_participants').select('id').eq('chat_id', currentChatId).eq('user_id', otherId);
            if (existing && existing.length > 0) {
                alert(`${otherName} is already in the group.`);
            } else {
                const { error } = await sb.from('chat_participants').insert({ chat_id: currentChatId, user_id: otherId });
                if (error) throw error;
                alert(`${otherName} added to the group!`);
            }
        } catch(e) {
            console.error(e);
            alert("Failed to add user to group.");
        }
        document.getElementById('search-overlay').classList.add('hidden');
        isAddingToGroup = false;
        return;
    }

    // EXISTING LOGIC: Standard 1:1 Chat
    try {
        const { data: myChats, error: myChatsError } = await sb.from('chat_participants')
            .select('chat_id')
            .eq('user_id', currentUser.id);
        
        if (myChatsError) {
            console.error("Error fetching your chats:", myChatsError);
            return;
        }

        const chatIds = myChats.map(c => c.chat_id);
        let targetChatId = null;
        
        if (chatIds.length > 0) {
            const { data: commonChats, error: commonChatsError } = await sb.from('chat_participants')
                .select('chat_id, chats!inner(is_group)')
                .in('chat_id', chatIds)
                .eq('user_id', otherId)
                .eq('chats.is_group', false);
                
            if (commonChatsError) {
                console.error("Error finding common chat:", commonChatsError);
            } else if (commonChats && commonChats.length > 0) {
                targetChatId = commonChats[0].chat_id;
            }
        }

        document.getElementById('search-overlay').classList.add('hidden');
        
        if (targetChatId) {
            openChat(targetChatId, otherName);
        } else {
            const { data: newChat, error: createChatError } = await sb.from('chats')
                .insert({ is_group: false })
                .select()
                .single();
                
            if (createChatError) {
                console.error("Error creating chat:", createChatError);
                alert("Failed to create chat.");
                return;
            }

            const { error: addParticipantsError } = await sb.from('chat_participants')
                .insert([
                    { chat_id: newChat.id, user_id: currentUser.id },
                    { chat_id: newChat.id, user_id: otherId }
                ]);
                
            if (addParticipantsError) {
                console.error("Error adding participants:", addParticipantsError);
                alert("Failed to add participants.");
                return;
            }

            await loadChats(); 
            openChat(newChat.id, otherName);
        }
    } catch (err) {
        console.error("Unexpected error in handleUserSearchClick:", err);
        alert("Something went wrong while trying to start the chat.");
    }
}

// Group Creation
document.getElementById('open-create-group').onclick = () => {
    document.getElementById('group-overlay').classList.remove('hidden');
    selectedGroupMembers = [currentUser.id];
    document.getElementById('group-members-list').innerHTML = '';
};

document.getElementById('group-member-search').addEventListener('input', async (e) => {
    const q = e.target.value;
    if(q.length < 3) return;
    const { data } = await sb.from('profiles').select('*').ilike('username', `%${q}%`).limit(3);
    const list = document.getElementById('group-members-list');
    list.innerHTML = '';
    data.forEach(u => {
        if(selectedGroupMembers.includes(u.id)) return;
        const div = document.createElement('div');
        div.textContent = `+ Add ${u.username}`;
        div.onclick = () => {
            selectedGroupMembers.push(u.id);
            alert(`Added ${u.username}`);
            e.target.value = ''; 
        };
        list.appendChild(div);
    });
});

document.getElementById('create-group-btn').onclick = async () => {
    const name = document.getElementById('group-name-input').value;
    if(!name || selectedGroupMembers.length < 2) return alert("Please name group and add at least 1 person.");

    const { data: chat } = await sb.from('chats').insert({ is_group: true, group_name: name, admin_id: currentUser.id }).select().single();
    
    const participants = selectedGroupMembers.map(uid => ({ chat_id: chat.id, user_id: uid }));
    await sb.from('chat_participants').insert(participants);

    document.getElementById('group-overlay').classList.add('hidden');
    loadChats();
};

// --- 7. CHAT & MESSAGING ---
// NEW: Accepts isGroup parameter to modify the UI
async function openChat(chatId, title, isGroup = false) {
    currentChatId = chatId;
    document.getElementById('chat-title').textContent = title;
    
    // --- INJECT GROUP ACTIONS (Add Person / Exit) ---
    let oldActions = document.getElementById('group-actions');
    if (oldActions) oldActions.remove();

    if (isGroup) {
        const actionsDiv = document.createElement('div');
        actionsDiv.id = 'group-actions';
        actionsDiv.style.marginLeft = 'auto'; // Push to the right
        actionsDiv.style.display = 'flex';
        actionsDiv.style.alignItems = 'center';

        // Add Person Icon
        const addBtn = document.createElement('i');
        addBtn.className = 'ri-user-add-line icon-btn';
        addBtn.style.marginRight = '15px';
        addBtn.style.fontSize = '1.3rem';
        addBtn.title = "Add Member";
        addBtn.onclick = () => {
            isAddingToGroup = true;
            document.getElementById('search-overlay').classList.remove('hidden');
            document.getElementById('user-search').value = '';
            document.getElementById('search-results').innerHTML = '';
            document.getElementById('user-search').focus();
        };

        // Exit Group Icon
        const exitBtn = document.createElement('i');
        exitBtn.className = 'ri-logout-box-r-line icon-btn';
        exitBtn.style.color = 'var(--danger)';
        exitBtn.style.fontSize = '1.3rem';
        exitBtn.title = "Exit Group";
        exitBtn.onclick = async () => {
            if (confirm("Are you sure you want to exit this group?")) {
                const { error } = await sb.from('chat_participants')
                    .delete()
                    .eq('chat_id', chatId)
                    .eq('user_id', currentUser.id);
                
                if (error) alert("Could not exit. Check database policies.");
                else document.getElementById('back-to-home').click();
            }
        };

        actionsDiv.appendChild(addBtn);
        actionsDiv.appendChild(exitBtn);
        document.querySelector('.chat-header').appendChild(actionsDiv);
    }
    // ------------------------------------------------
    
    showScreen('chat');
    
    const area = document.getElementById('messages-area');
    area.innerHTML = '';

    // Load History Silently
    const { data: msgs } = await sb.from('messages')
        .select('*')
        .eq('chat_id', chatId)
        .order('created_at', { ascending: true });
        
    if(msgs) {
        msgs.forEach(msg => renderMessage(msg)); 
    }
    scrollToBottom();

    // Subscribe to Realtime Messages
    if(activeSubscription) sb.removeChannel(activeSubscription);
    
    activeSubscription = sb.channel(`chat:${chatId}`)
        .on('postgres_changes', 
            { event: 'INSERT', schema: 'public', table: 'messages', filter: `chat_id=eq.${chatId}` }, 
            payload => {
                renderMessage(payload.new); 
                scrollToBottom();
            }
        ).subscribe();
}

function renderMessage(msg) {
    const isMe = msg.sender_id === currentUser.id;
    const div = document.createElement('div');
    div.className = `message ${isMe ? 'msg-sent' : 'msg-received'}`;
    
    if(msg.type === 'image') {
        div.innerHTML = `<img src="${msg.content}" style="max-width:200px; border-radius:10px;">`;
    } else {
        div.textContent = msg.content;
    }
    
    document.getElementById('messages-area').appendChild(div);
}

// SEND + SHOOTING STAR LOGIC
document.getElementById('send-btn').addEventListener('click', sendMessage);
document.getElementById('message-input').addEventListener('keypress', (e) => {
    if(e.key === 'Enter') sendMessage();
});

// --- IMAGE UPLOAD LOGIC ---
document.getElementById('file-upload').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    // Temporarily change the attachment icon to a loading state
    const attachmentLabel = document.querySelector('label[for="file-upload"]');
    const originalIcon = attachmentLabel.innerHTML;
    attachmentLabel.innerHTML = '⏳';

    try {
        const fileExt = file.name.split('.').pop();
        const fileName = `${currentUser.id}-${Date.now()}.${fileExt}`;
        
        const { error: uploadError } = await sb.storage
            .from('chat-images')
            .upload(fileName, file);

        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = sb.storage
            .from('chat-images')
            .getPublicUrl(fileName);

        await sb.from('messages').insert({ 
            chat_id: currentChatId, 
            sender_id: currentUser.id, 
            content: publicUrl,
            type: 'image' 
        });

    } catch (err) {
        console.error("Upload error:", err);
        alert("Failed to upload image. Check console for details.");
    } finally {
        e.target.value = '';
        attachmentLabel.innerHTML = originalIcon;
    }
});

async function sendMessage() {
    const input = document.getElementById('message-input');
    const text = input.value;
    if(!text) return;

    // --- SHOOTING STAR ANIMATION ---
    const bg = document.querySelector('.chat-bg-animation');
    const star = document.createElement('div');
    star.className = 'star';
    
    const randomY = Math.floor(Math.random() * 50) + 50; 
    const randomX = Math.floor(Math.random() * 50) + 20; 
    
    star.style.bottom = `${randomY}px`;
    star.style.right = `${randomX}px`;
    
    bg.appendChild(star);
    setTimeout(() => star.remove(), 800);
    // -------------------------------

    input.value = '';
    
    await sb.from('messages').insert({ 
        chat_id: currentChatId, 
        sender_id: currentUser.id, 
        content: text 
    });
}

function scrollToBottom() {
    const area = document.getElementById('messages-area');
    area.scrollTop = area.scrollHeight;
}

document.getElementById('back-to-home').onclick = () => {
    showScreen('home');
    if(activeSubscription) sb.removeChannel(activeSubscription);
    loadChats(); // Reload to trigger falling animation again
};

// Start App
init();