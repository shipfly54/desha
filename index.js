const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ActivityType,
  Collection,
  Partials
} = require('discord.js');
const { Client: SelfbotClient } = require('discord.js-selfbot-v13');
const fs = require('fs');
const { token } = require('./config.json');

// إعدادات البوت - خفيفة جدًا
const MAX_CLIENTS = 100; // تقليل كبير في عدد العملاء
const TOKENS_PATH = './tokens.json';
const LOG_PATH = './bot.log';
const OWNER_ID = '1402105873614241793';
const HEALTH_CHECK_INTERVAL = 7200000; // ساعتان - زيادة كبيرة
const MEMORY_CHECK_INTERVAL = 900000; // 15 دقيقة
const MAX_MEMORY_USAGE = 400; // 400MB كحد أقصى - تقليل كبير

// إنشاء ملف السجل إذا لم يكن موجودًا
if (!fs.existsSync(LOG_PATH)) {
  fs.writeFileSync(LOG_PATH, '');
}

// تخزين العملاء النشطين
const activeClients = [];
const userClients = new Map();

// دالة تسجيل الأحداث بسيطة
function log(message) {
  const timestamp = new Date().toISOString();
  const logMessage = `[${timestamp}] ${message}\n`;
  console.log(logMessage.trim());
  fs.appendFileSync(LOG_PATH, logMessage);
}

// دالة معالجة الأخطاء بسيطة
function handleError(error, context = '') {
  log(`خطأ في ${context}: ${error.message}`);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel],
  // إعدادات لتقليل استهلاك الموارد
  restTimeOffset: 0,
  restRequestTimeout: 30000,
  retryLimit: 1,
  failIfNotExists: false
});

// دالة التحقق من صحة رابط الصورة
function isValidImageUrl(url) {
  if (!url) return false;
  
  try {
    new URL(url);
  } catch (e) {
    return false;
  }
  
  const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
  return imageExtensions.some(ext => url.toLowerCase().includes(ext));
}

// دالة التحقق من صحة التوكن - مبسطة
async function validateToken(token, type) {
  try {
    if (type === 'bot') {
      const tempClient = new Client({ 
        intents: [GatewayIntentBits.Guilds],
        restTimeOffset: 0,
        restRequestTimeout: 10000,
        retryLimit: 0
      });
      await tempClient.login(token);
      tempClient.destroy();
      return true;
    } else {
      const tempClient = new SelfbotClient();
      await tempClient.login(token);
      tempClient.destroy();
      return true;
    }
  } catch (err) {
    return false;
  }
}

// دالة تسجيل الدخول - مبسطة
async function loginWithRetry(client, token) {
  try {
    await client.login(token);
    return true;
  } catch (err) {
    log(`فشل تسجيل الدخول: ${err.message}`);
    return false;
  }
}

// دالة فحص استخدام الذاكرة - محسنة
function checkMemoryUsage() {
  const memoryUsage = process.memoryUsage();
  const usedMB = Math.round(memoryUsage.heapUsed / 1024 / 1024);
  
  if (usedMB > MAX_MEMORY_USAGE) {
    log(`⚠️ استهلاك الذاكرة مرتفع (${usedMB}MB)`);
    
    if (global.gc) {
      global.gc();
      log('تم تشغيل جمع القمامة يدويًا');
    }
    
    // إذا كانت الذاكرة لا تزال مرتفعة، قم بإيقاف بعض العملاء
    if (usedMB > MAX_MEMORY_USAGE * 1.2) {
      log(`⚠️ الذاكرة لا تزال مرتفعة جدًا، سيتم إيقاف بعض العملاء`);
      // إيقاف أقدم 10% من العملاء
      const clientsToStop = Math.ceil(activeClients.length * 0.1);
      for (let i = 0; i < clientsToStop; i++) {
        if (activeClients[i] && activeClients[i].client && activeClients[i].client.destroy) {
          activeClients[i].client.destroy();
          activeClients.splice(i, 1);
          log(`تم إيقاف عميل لتوفير الذاكرة`);
        }
      }
    }
  }
}

// دالة إضافة عميل - محسنة
function addClient(client, userId, tokenType, streamName, imageUrl) {
  // التحقق من الحد الأقصى للعملاء
  if (activeClients.length >= MAX_CLIENTS) {
    log(`الوصول إلى الحد الأقصى للعملاء (${MAX_CLIENTS})، سيتم إيقاف أقدم عميل`);
    // إيقاف أقدم عميل
    if (activeClients[0] && activeClients[0].client && activeClients[0].client.destroy) {
      activeClients[0].client.destroy();
      activeClients.shift();
    }
  }
  
  const clientData = { client, userId, tokenType, streamName, imageUrl };
  activeClients.push(clientData);
  
  // إذا كان توكن مستخدم، احفظه في userClients
  if (tokenType === 'user') {
    const oldClient = userClients.get(userId);
    if (oldClient && oldClient !== client && oldClient.destroy) {
      oldClient.destroy();
    }
    userClients.set(userId, client);
  }
  
  // إضافة مستمع للأخطاء
  client.on('error', (err) => {
    handleError(err, `العميل ${client.user?.tag || 'غير معروف'}`);
  });
  
  client.on('disconnect', () => {
    log(`انقطع اتصال العميل ${client.user?.tag || 'غير معروف'}`);
  });
}

// دالة الفحص الصحي للعملاء - مبسطة
function healthCheck() {
  log('بدء الفحص الصحي للعملاء');
  
  // فقط إزالة العملاء غير النشطين
  for (let i = activeClients.length - 1; i >= 0; i--) {
    const clientData = activeClients[i];
    if (!clientData.client || clientData.client.destroyed) {
      activeClients.splice(i, 1);
      log(`تم إزالة عميل غير نشط من القائمة`);
    }
  }
  
  log(`عدد العملاء النشطين بعد الفحص: ${activeClients.length}`);
}

// دالة تشغيل العملاء المحفوظين - مبسطة
async function startSavedClients() {
  try {
    if (!fs.existsSync(TOKENS_PATH)) {
      log('ملف التوكنات غير موجود');
      return;
    }
    
    const tokens = JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8'));
    let successCount = 0;
    let failCount = 0;
    
    // تحديد عدد التوكنات التي سيتم تشغيلها في المرة الواحدة
    const maxTokensToStart = Math.min(30, MAX_CLIENTS);
    let tokensStarted = 0;
    
    for (const [userId, userTokens] of Object.entries(tokens)) {
      for (const tokenData of userTokens) {
        if (tokensStarted >= maxTokensToStart) {
          log(`تم الوصول إلى الحد الأقصى لعدد التوكنات التي سيتم تشغيلها (${maxTokensToStart})`);
          break;
        }
        
        try {
          const { token, streamName, type, imageUrl } = tokenData;
          
          // التحقق من صحة التوكن
          const isValid = await validateToken(token, type);
          if (!isValid) {
            log(`توكن غير صالح (${type}): ${token.substring(0, 10)}...`);
            failCount++;
            continue;
          }
          
          let savedClient;
          
          if (type === 'bot') {
            savedClient = new Client({ 
              intents: [GatewayIntentBits.Guilds],
              restTimeOffset: 0,
              restRequestTimeout: 30000,
              retryLimit: 1
            });
            
            savedClient.once('ready', () => {
              const activity = {
                name: streamName,
                type: ActivityType.Streaming,
                url: 'https://www.twitch.tv/twitch'
              };
              
              if (imageUrl) {
                activity.assets = {
                  large_image: imageUrl,
                  large_text: streamName
                };
              }
              
              savedClient.user.setPresence({
                activities: [activity],
                status: 'online'
              });
              
              log(`✅ تم تشغيل البوت ${savedClient.user.tag} بحالة: ${streamName}`);
              successCount++;
            });
            
            await loginWithRetry(savedClient, token);
            addClient(savedClient, userId, 'bot', streamName, imageUrl);
            tokensStarted++;
            
          } else if (type === 'user') {
            savedClient = new SelfbotClient();
            
            savedClient.on('ready', () => {
              const activity = {
                name: streamName,
                type: 1,
                url: 'https://www.twitch.tv/twitch'
              };
              
              if (imageUrl) {
                activity.assets = {
                  large_image: imageUrl,
                  large_text: streamName
                };
              }
              
              savedClient.user.setPresence({
                activities: [activity],
                status: 'online'
              });
              
              log(`✅ تم تشغيل المستخدم ${savedClient.user.tag} بحالة: ${streamName}`);
              successCount++;
            });
            
            await loginWithRetry(savedClient, token);
            addClient(savedClient, userId, 'user', streamName, imageUrl);
            tokensStarted++;
          }
        } catch (err) {
          handleError(err, `تشغيل توكن (${tokenData.type})`);
          failCount++;
        }
      }
      
      if (tokensStarted >= maxTokensToStart) {
        break;
      }
    }
    
    log(`اكتمل تحميل التوكنات: ${successCount} نجاح, ${failCount} فشل`);
  } catch (err) {
    handleError(err, 'تحميل التوكنات');
  }
}

// أمر لوحة التحكم - مبسط
const panelStream = {
  name: 'panel-stream',
  async execute(message) {
    try {
      if (message.author.id !== OWNER_ID) {
        return message.reply("❌ ليس لديك إذن لاستخدام هذا الأمر.");
      }

      const embed = new EmbedBuilder()
        .setTitle('🎥 Stream Panel')
        .setDescription(`
✨ **طـريـقـه تـشـغـيـل بـوتـك او حـسـابـك حـالـه اسـتـريـم**

⚡ 1 - الـخـدمـه **مـجـانـا**  
🚫 2 - مـمـنوع الاستخدام لـ **الأغـراض الـسـيـئه**  
🛡️ 3 - البوت بدون **لوج** والطريقه **آمـنـه**  
🔑 4 - تقدر تحط أكتر من **تـوكـن بـوت أو حـسـاب**  
🚀 5 - البوت تـحـت **التـطـويـر**

-# ملحوظه لو توكنك او توكن البوت اتغير حاله الاستريم هتتشال

🔗 [📌 طـريـقـه تـجـيـب تـوكـن حـسـابـك](https://www.youtube.com/watch?v=xBe76Z7E104)
`)
        .setImage('https://cdn.discordapp.com/attachments/1392168716636131429/1421970121466974379/Services_Bot_.png')
        .setColor('#000000');

      // الصف الأول من الأزرار
      const firstRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('bot_token').setLabel('🎯 توكن بوت').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('user_token').setLabel('👤 توكن حساب').setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId('token_count').setLabel('📊 عدد التوكنات').setStyle(ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId('delete_all_tokens').setLabel('🗑️ حذف كل التوكنات').setStyle(ButtonStyle.Danger)
      );

      await message.channel.send({ 
        embeds: [embed], 
        components: [firstRow] 
      });
    } catch (err) {
      handleError(err, 'أمر لوحة التحكم');
      message.reply('❌ حدث خطأ أثناء تنفيذ الأمر.').catch(() => {});
    }
  },

  async handleInteraction(interaction) {
    try {
      if (!interaction || !interaction.isButton() && !interaction.isModalSubmit()) {
        return;
      }

      if (interaction.isButton()) {
        // ===== BOT TOKEN =====
        if (interaction.customId === 'bot_token') {
          const modal = new ModalBuilder().setCustomId('submit_bot').setTitle('اكـتـب التـوكـن و الـبايـو بـتاع الـبـوت');

          const tokenInput = new TextInputBuilder()
            .setCustomId('token')
            .setLabel('🔐 اكـتـب الـتـوكـن هنا')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

          const streamNameInput = new TextInputBuilder()
            .setCustomId('streamName')
            .setLabel('بـايو الـبـوت')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

          const imageUrlInput = new TextInputBuilder()
            .setCustomId('imageUrl')
            .setLabel('رابط الصورة (اختياري)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setPlaceholder('https://example.com/image.png');

          modal.addComponents(
            new ActionRowBuilder().addComponents(tokenInput),
            new ActionRowBuilder().addComponents(streamNameInput),
            new ActionRowBuilder().addComponents(imageUrlInput)
          );
          
          try {
            return await interaction.showModal(modal);
          } catch (modalErr) {
            handleError(modalErr, 'عرض النموذج (bot_token)');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء عرض النموذج.', ephemeral: true }).catch(() => {});
            }
          }
        }

        // ===== USER TOKEN =====
        if (interaction.customId === 'user_token') {
          const modal = new ModalBuilder().setCustomId('submit_user_token').setTitle('أدخل توكن الحساب');

          const tokenInput = new TextInputBuilder()
            .setCustomId('userToken')
            .setLabel('🔐 اكـتـب الـتـوكـن هنا')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

          const streamNameInput = new TextInputBuilder()
            .setCustomId('streamName')
            .setLabel('بـايو الـحـساب')
            .setStyle(TextInputStyle.Short)
            .setRequired(true);

          const imageUrlInput = new TextInputBuilder()
            .setCustomId('imageUrl')
            .setLabel('رابط الصورة (اختياري)')
            .setStyle(TextInputStyle.Short)
            .setRequired(false)
            .setPlaceholder('https://example.com/image.png');

          modal.addComponents(
            new ActionRowBuilder().addComponents(tokenInput),
            new ActionRowBuilder().addComponents(streamNameInput),
            new ActionRowBuilder().addComponents(imageUrlInput)
          );
          
          try {
            return await interaction.showModal(modal);
          } catch (modalErr) {
            handleError(modalErr, 'عرض النموذج (user_token)');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء عرض النموذج.', ephemeral: true }).catch(() => {});
            }
          }
        }

        // ===== TOKEN COUNT =====
        if (interaction.customId === 'token_count') {
          try {
            const tokens = fs.existsSync(TOKENS_PATH) ? JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) : {};
            const userTokens = tokens[interaction.user.id] || [];
            return await interaction.reply({ content: `**عـدد تـوكـنـاتـك : ${userTokens.length} **`, ephemeral: true });
          } catch (err) {
            handleError(err, 'عرض عدد التوكنات');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء عرض عدد التوكنات.', ephemeral: true }).catch(() => {});
            }
          }
        }

        // ===== DELETE ALL TOKENS =====
        if (interaction.customId === 'delete_all_tokens') {
          if (interaction.user.id !== OWNER_ID) {
            try {
              return await interaction.reply({ content: '❌ انت مش مسموحلك تستخدم الزر ده.', ephemeral: true });
            } catch (err) {
              handleError(err, 'رد على حذف التوكنات (غير مصرح)');
            }
            return;
          }

          try {
            fs.writeFileSync(TOKENS_PATH, JSON.stringify({}, null, 2));
            
            // إيقاف جميع العملاء
            activeClients.forEach(ac => {
              if (ac.client && ac.client.destroy) ac.client.destroy();
            });
            activeClients.length = 0;
            
            // مسح الرسائل المنتظرة
            userClients.clear();
            
            log(`تم حذف جميع التوكنات بواسطة ${interaction.user.tag}`);
            return await interaction.reply({ content: '🗑️ تم مسح كل التوكنات بنجاح.', ephemeral: true });
          } catch (err) {
            handleError(err, 'حذف التوكنات');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء حذف التوكنات.', ephemeral: true }).catch(() => {});
            }
          }
        }
      }

      if (interaction.isModalSubmit()) {
        // ===== SAVE BOT TOKEN =====
        if (interaction.customId === 'submit_bot') {
          try {
            await interaction.deferReply({ ephemeral: true });

            const tokenValue = interaction.fields.getTextInputValue('token');
            const streamName = interaction.fields.getTextInputValue('streamName') || 'Live Stream';
            let imageUrl = interaction.fields.getTextInputValue('imageUrl') || null;
            
            if (imageUrl && !isValidImageUrl(imageUrl)) {
              return await interaction.editReply({ content: '❌ رابط الصورة غير صالح. تأكد من أنه رابط مباشر لصورة (ينتهي بـ .jpg, .png, .gif, etc.)' });
            }
            
            // التحقق من صحة التوكن
            const isValid = await validateToken(tokenValue, 'bot');
            if (!isValid) {
              return await interaction.editReply({ content: '❌ التوكن غير صالح أو لا يعمل.' });
            }
            
            const tokens = fs.existsSync(TOKENS_PATH) ? JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) : {};

            if (!tokens[interaction.user.id]) tokens[interaction.user.id] = [];
            tokens[interaction.user.id].push({ 
              token: tokenValue, 
              streamName, 
              type: 'bot',
              imageUrl
            });
            
            fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));

            const botClient = new Client({ 
              intents: [GatewayIntentBits.Guilds],
              restTimeOffset: 0,
              restRequestTimeout: 30000,
              retryLimit: 1
            });
            
            botClient.once('ready', () => {
              const activity = {
                name: streamName,
                type: ActivityType.Streaming,
                url: 'https://www.twitch.tv/monstercat'
              };
              
              if (imageUrl) {
                activity.assets = {
                  large_image: imageUrl,
                  large_text: streamName
                };
              }
              
              botClient.user.setPresence({
                activities: [activity],
                status: 'online'
              });
              
              log(`✅ تم تشغيل البوت ${botClient.user.tag} بحالة: ${streamName}`);
            });

            try {
              await loginWithRetry(botClient, tokenValue);
              addClient(botClient, interaction.user.id, 'bot', streamName, imageUrl);
              
              await interaction.editReply({ 
                content: '✅ تم حفظ التوكن، وجاري تشغيله في وضع Stream.' + 
                         (imageUrl ? '\n🖼️ تم تعيين الصورة في الحالة.' : '')
              });
              
              log(`تمت إضافة توكن بوت جديد بواسطة ${interaction.user.tag}`);
            } catch (err) {
              handleError(err, 'تشغيل توكن البوت');
              await interaction.editReply({ content: '❌ فشل حفظ أو تشغيل التوكن.' });
            }
          } catch (err) {
            handleError(err, 'حفظ توكن البوت');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء حفظ توكن البوت.', ephemeral: true }).catch(() => {});
            }
          }
        }

        // ===== SAVE USER TOKEN =====
        if (interaction.customId === 'submit_user_token') {
          try {
            await interaction.deferReply({ ephemeral: true });

            const tokenValue = interaction.fields.getTextInputValue('userToken');
            const streamName = interaction.fields.getTextInputValue('streamName') || 'Live Stream';
            let imageUrl = interaction.fields.getTextInputValue('imageUrl') || null;
            
            if (imageUrl && !isValidImageUrl(imageUrl)) {
              return await interaction.editReply({ content: '❌ رابط الصورة غير صالح. تأكد من أنه رابط مباشر لصورة (ينتهي بـ .jpg, .png, .gif, etc.)' });
            }
            
            // التحقق من صحة التوكن
            const isValid = await validateToken(tokenValue, 'user');
            if (!isValid) {
              return await interaction.editReply({ content: '❌ التوكن غير صالح أو لا يعمل.' });
            }
            
            const tokens = fs.existsSync(TOKENS_PATH) ? JSON.parse(fs.readFileSync(TOKENS_PATH, 'utf8')) : {};

            if (!tokens[interaction.user.id]) tokens[interaction.user.id] = [];
            tokens[interaction.user.id].push({ 
              token: tokenValue, 
              streamName, 
              type: 'user',
              imageUrl
            });
            
            fs.writeFileSync(TOKENS_PATH, JSON.stringify(tokens, null, 2));

            const userClient = new SelfbotClient();

            userClient.on('ready', () => {
              const activity = {
                name: streamName,
                type: 1,
                url: 'https://www.twitch.tv/lirik'
              };
              
              if (imageUrl) {
                activity.assets = {
                  large_image: imageUrl,
                  large_text: streamName
                };
              }
              
              userClient.user.setPresence({
                activities: [activity],
                status: 'online'
              });
              
              log(`✅ تم تشغيل المستخدم ${userClient.user.tag} بحالة: ${streamName}`);
            });

            try {
              await loginWithRetry(userClient, tokenValue);
              addClient(userClient, interaction.user.id, 'user', streamName, imageUrl);

              await interaction.editReply({
                content: `✅ الحساب شغال في وضع Stream!

**نصيحة :**
تأكد في إعدادات الحساب 
(User Settings > Activity Privacy) - Share your activity status with others
 وإلا مش هيظهر الـStream.

تم تفعيل الاستريم تلقائيًا!` +
(imageUrl ? '\n🖼️ تم تعيين الصورة في الحالة.' : '')
              });

              log(`تمت إضافة توكن مستخدم جديد بواسطة ${interaction.user.tag}`);
            } catch (err) {
              handleError(err, 'تشغيل توكن المستخدم');
              await interaction.editReply({ content: '❌ التوكن غير صالح أو الحساب محظور.' });
            }
          } catch (err) {
            handleError(err, 'حفظ توكن المستخدم');
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({ content: '❌ حدث خطأ أثناء حفظ توكن المستخدم.', ephemeral: true }).catch(() => {});
            }
          }
        }
      }
    } catch (err) {
      handleError(err, 'معالجة التفاعل');
      
      if (interaction && !interaction.replied && !interaction.deferred) {
        try {
          await interaction.reply({ content: '❌ حدث خطأ أثناء معالجة طلبك.', ephemeral: true }).catch(() => {});
        } catch (replyErr) {
          log(`فشل الرد على التفاعل: ${replyErr.message}`);
        }
      }
    }
  }
};

// تسجيل الأوامر
client.commands = new Collection();
client.commands.set('panel-stream', panelStream);

// عند تشغيل البوت
client.once('ready', async () => {
  try {
    log(`✅ البوت الرئيسي ${client.user.tag} شغال!`);
    
    // تحميل التوكنات المحفوظة
    await startSavedClients();
    
    // إعداد حالة البوت
    client.user.setPresence({
      activities: [{ name: '!panel-stream', type: ActivityType.Playing }],
      status: 'online'
    });
    
    // بدء الفحص الصحي الدوري
    setInterval(healthCheck, HEALTH_CHECK_INTERVAL);
    
    // بدء فحص الذاكرة الدوري
    setInterval(checkMemoryUsage, MEMORY_CHECK_INTERVAL);
    
    log(`تم بدء جميع أنظمة المراقبة والصيانة`);
    
  } catch (err) {
    handleError(err, 'بدء تشغيل البوت');
  }
});

// معالجة الرسائل
client.on('messageCreate', async (message) => {
  try {
    if (message.author.bot || !message.content.startsWith('!')) return;
    const args = message.content.slice(1).trim().split(/ +/);
    const commandName = args.shift().toLowerCase();
    const command = client.commands.get(commandName);
    if (command?.execute) await command.execute(message);
  } catch (err) {
    handleError(err, 'معالجة الرسالة');
  }
});

// معالجة التفاعلات
client.on('interactionCreate', async (interaction) => {
  try {
    if (!interaction || !interaction.id) {
      log('تم استلام تفاعل غير صالح');
      return;
    }
    
    if (interaction.createdTimestamp && Date.now() - interaction.createdTimestamp > 900000) {
      log('تم تجاهل تفاعل منتهي الصلاحية');
      return;
    }
    
    const panel = client.commands.get('panel-stream');
    if (panel?.handleInteraction) await panel.handleInteraction(interaction);
  } catch (err) {
    handleError(err, 'معالجة التفاعل');
  }
});

// معالجة الأخطاء العالمية
process.on('unhandledRejection', (reason, promise) => {
  handleError(new Error(reason), 'وعد غير معالج');
});

process.on('uncaughtException', (error) => {
  handleError(error, 'خطأ غير متوقع');
});

client.on('error', (error) => {
  handleError(error, 'خطأ في API ديسكورد');
});

// تسجيل الدخول
client.login(token).catch(err => {
  handleError(err, 'تسجيل الدخول');
  process.exit(1);
});