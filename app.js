const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { promisify } = require('util');
const cookieParser = require('cookie-parser');
const coursedata = require('./course.json');
const registrationCourses = require('./allcoursec.json');
const usersFile = path.join(__dirname, 'user.json');
const courseRegistrationsFile = path.join(__dirname, 'courseregistration.json');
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

function readCourseRegistrations() {
    const contents = fs.readFileSync(courseRegistrationsFile, 'utf8').trim();
    const registrations = contents ? JSON.parse(contents) : [];
    if (!Array.isArray(registrations)) {
        throw new TypeError('courseregistration.json must contain a JSON array.');
    }
    return registrations;
}

function writeCourseRegistrations(registrations) {
    fs.writeFileSync(courseRegistrationsFile, JSON.stringify(registrations, null, 2), 'utf8');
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

async function registerUser(nameValue, emailValue, passwordValue) {
    const name = typeof nameValue === 'string' ? nameValue.trim() : '';
    const email = typeof emailValue === 'string' ? emailValue.trim().toLowerCase() : '';
    const password = typeof passwordValue === 'string' ? passwordValue : '';

    if (name.length < 2 || name.length > 80) {
        return { status: 400, error: 'Enter a name between 2 and 80 characters.' };
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { status: 400, error: 'Enter a valid email address.' };
    }
    if (password.length < 8 || password.length > 128) {
        return { status: 400, error: 'Password must be between 8 and 128 characters.' };
    }

    const existingUsers = readUsers();
    if (existingUsers.length >= maxUsers) {
        return { status: 409, error: 'Registration is full. EdStar can accept up to 50 users.' };
    }
    if (existingUsers.some((user) => user.email === email)) {
        return { status: 409, error: 'An account with that email already exists.' };
    }

    const passwordData = await hashPassword(password);
    const users = readUsers();
    if (users.length >= maxUsers) {
        return { status: 409, error: 'Registration is full. EdStar can accept up to 50 users.' };
    }
    if (users.some((user) => user.email === email)) {
        return { status: 409, error: 'An account with that email already exists.' };
    }

    const id = getNextUserId(users);
    if (id === null) {
        return { status: 409, error: 'Registration is full. EdStar can accept up to 50 users.' };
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
    return { user };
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
    req.currentUser = typeof userId === 'string'
        ? readUsers().find((storedUser) => String(storedUser.id) === userId)
        : null;

    res.locals.currentUser = req.currentUser
        ? { id: req.currentUser.id, name: req.currentUser.name, email: req.currentUser.email }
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
    const result = await registerUser(req.body.name, req.body.email, req.body.password);
    if (result.error) {
        return res.status(result.status).render('signup', { error: result.error });
    }
    setAuthCookie(res, result.user);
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

app.get('/api/courses', (req, res) => {
    res.json(registrationCourses);
});

app.get('/api/me', (req, res) => {
    const user = req.currentUser;
    res.json({
        user: user ? { id: user.id, name: user.name, email: user.email } : null,
    });
});

app.post('/api/register', async (req, res) => {
    const result = await registerUser(req.body.name, req.body.email, req.body.password);
    if (result.error) {
        return res.status(result.status).json({ message: result.error });
    }

    setAuthCookie(res, result.user);
    return res.status(201).json({
        message: 'Account created successfully.',
        user: { id: result.user.id, name: result.user.name, email: result.user.email },
    });
});

app.get('/api/course-register', (req, res) => {
    if (!req.currentUser) {
        return res.status(401).json({ message: 'Sign in to view your course registrations.' });
    }

    const registrations = readCourseRegistrations().filter(
        (registration) => String(registration.userId) === String(req.currentUser.id)
    );
    return res.json({ registrations });
});

app.post('/api/course-register', (req, res) => {
    if (!req.currentUser) {
        return res.status(401).json({ message: 'Create an account or sign in before registering for a course.' });
    }

    const requestedCourseName = typeof req.body.courseName === 'string'
        ? req.body.courseName.trim()
        : '';
    const courseDetails = coursedata.find((item) => item.name === requestedCourseName);
    const registrationCourse = registrationCourses.find(
        (item) => item.course_name === requestedCourseName
    );
    if (!courseDetails && !registrationCourse) {
        return res.status(400).json({ message: 'Choose a valid course.' });
    }

    const courseName = courseDetails ? courseDetails.name : registrationCourse.course_name;
    const registrations = readCourseRegistrations();
    const alreadyRegistered = registrations.some(
        (registration) =>
            String(registration.userId) === String(req.currentUser.id) &&
            registration.courseName === courseName
    );
    if (alreadyRegistered) {
        return res({ message: 'You are already registered for this course.' });
    }

    const registration = {
        id: crypto.randomBytes(16).toString('hex'),
        userId: req.currentUser.id,
        userName: req.currentUser.name,
        courseName,
    };
    registrations.push(registration);
    writeCourseRegistrations(registrations);

    return res.status(201).json({ message: `Registered for ${courseName}.`, registration });
});

app.post('/register', (req, res) => {
    res.sendStatus(204);
});



app.listen(3000, () => {
    console.log('Server running at http://localhost:3000');
});
