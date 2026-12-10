const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { promisify } = require('util');
const cookieParser = require('cookie-parser');
const coursedata = require('./course.json');
const usersFile = path.join(__dirname, 'user.json');
const scrypt = promisify(crypto.scrypt);
const cookieSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const maxUsers = 50;

const app = express();

if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
    throw new Error('SESSION_SECRET must be set in production.');
}

if (!process.env.SESSION_SECRET) {
    console.warn('SESSION_SECRET is not set; sign-in cookies will expire when the app restarts.');
}

function readUsers() {
    const contents = fs.readFileSync(usersFile, 'utf8').trim();
    const users = contents ? JSON.parse(contents) : [];
    if (!Array.isArray(users)) {
        throw new TypeError('user.json must contain a JSON array.');
    }
    return users;
}

function writeUsers(users) {
    fs.writeFileSync(usersFile, JSON.stringify(users, null, 2), 'utf8');
}

function getNextUserId(users) {
    const assignedIds = new Set(
        users
            .map((user) => Number(user.id))
            .filter((id) => Number.isSafeInteger(id) && id >= 1 && id <= maxUsers)
    );

    for (let id = 1; id <= maxUsers; id += 1) {
        if (!assignedIds.has(id)) {
            return id;
        }
    }

    return null;
}

async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const passwordHash = await scrypt(password, salt, 64);
    return {
        salt: salt.toString('hex'),
        passwordHash: passwordHash.toString('hex'),
    };
}

async function verifyPassword(password, user) {
    if (typeof user.salt !== 'string' || typeof user.passwordHash !== 'string') {
        return false;
    }

    const salt = Buffer.from(user.salt, 'hex');
    const expectedHash = Buffer.from(user.passwordHash, 'hex');
    if (salt.length !== 16 || expectedHash.length !== 64) {
        return false;
    }

    const actualHash = await scrypt(password, salt, expectedHash.length);
    return crypto.timingSafeEqual(expectedHash, actualHash);
}

function setAuthCookie(res, user) {
    res.cookie('edstar_user', user.id, {
        signed: true,
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: '/',
    });
}

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(cookieParser(cookieSecret));
app.use((req, res, next) => {
    const userId = req.signedCookies.edstar_user;
    const user = typeof userId === 'string'
        ? readUsers().find((storedUser) => String(storedUser.id) === userId)
        : null;

    res.locals.currentUser = user
        ? { id: user.id, name: user.name, email: user.email }
        : null;
    next();
});

app.get(['/', '/home'], (req, res) => {
    res.render('Home', { coursedata });
});

app.get('/aboutus', (req, res) => {
    res.render('aboutus');
});

app.get('/course', (req, res) => {
    res.render('course', { coursedata });
});

app.get('/privacypolicy', (req, res) => {
    res.render('privacypolicy');
});

app.get('/team', (req, res) => {
    res.render('team');
});

app.get('/signup', (req, res) => {
    res.render('signup', { error: null });
});

app.post('/signup', async (req, res) => {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (name.length < 2 || name.length > 80) {
        return res.status(400).render('signup', { error: 'Enter a name between 2 and 80 characters.' });
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).render('signup', { error: 'Enter a valid email address.' });
    }
    if (password.length < 8 || password.length > 128) {
        return res.status(400).render('signup', { error: 'Password must be between 8 and 128 characters.' });
    }
    const existingUsers = readUsers();
    if (existingUsers.length >= maxUsers) {
        return res.status(409).render('signup', { error: 'Registration is full. EdStar can accept up to 50 users.' });
    }
    if (existingUsers.some((user) => user.email === email)) {
        return res.status(409).render('signup', { error: 'An account with that email already exists.' });
    }

    const passwordData = await hashPassword(password);
    const users = readUsers();
    if (users.length >= maxUsers) {
        return res.status(409).render('signup', { error: 'Registration is full. EdStar can accept up to 50 users.' });
    }
    if (users.some((user) => user.email === email)) {
        return res.status(409).render('signup', { error: 'An account with that email already exists.' });
    }

    const id = getNextUserId(users);
    if (id === null) {
        return res.status(409).render('signup', { error: 'Registration is full. EdStar can accept up to 50 users.' });
    }
    const user = {
        id,
        name,
        email,
        ...passwordData,
        createdAt: new Date().toISOString(),
    };
    users.push(user);
    writeUsers(users);
    setAuthCookie(res, user);
    return res.redirect('/#home');
});

app.get('/signin', (req, res) => {
    res.render('signin', { error: null });
});

app.post('/signin', async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const user = readUsers().find((storedUser) => storedUser.email === email);

    if (!user || !(await verifyPassword(password, user))) {
        return res.status(401).render('signin', { error: 'Invalid email or password.' });
    }

    setAuthCookie(res, user);
    return res.redirect('/#home');
});

app.post('/logout', (req, res) => {
    res.clearCookie('edstar_user', {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
    });
    res.redirect('/#home');
});

app.get('/about', (req, res) => {
    res.redirect('/aboutus');
});

app.get('/allcoursec', (req, res) => {
    res.json(coursedata);
});

app.post('/register', (req, res) => {
    res.sendStatus(204);
});



app.listen(3000, () => {
    console.log('Server running at http://localhost:3000');
});
